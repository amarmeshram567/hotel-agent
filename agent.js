// The hotel agent. Runs the day by polling events and acting on them.
//
// Run with:  HOTEL_API_KEY=... node agent.js
// Progress is saved to state.json, so you can stop and restart safely.

import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { config } from "./config.js";
import { HotelApi, ApiError } from "./api.js";
import {
  chooseRoom, classifyMessage, replyText, nextCleaningTargets,
} from "./rules.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function log(msg) {
  const stamp = new Date().toTimeString().slice(0, 8);
  const line = `[${stamp}] ${msg}`;
  console.log(line);
  await fs.appendFile(config.logFile, line + "\n");
}

// Turn hotel_time into minutes since midnight. Accepts "HH:MM" or an ISO timestamp.
export function hotelMinutes(hotelTime) {
  if (!hotelTime) return null;
  const s = String(hotelTime);
  const m = s.match(/(\d{1,2}):(\d{2})/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.getHours() * 60 + d.getMinutes();
  return null;
}

// Accept either a bare array or an object wrapping the array.
function listOf(data, key) {
  if (Array.isArray(data)) return data;
  return data?.[key] ?? [];
}

class State {
  constructor() {
    this.cursor = 0;            // last event id handled
    this.dirty = {};            // room -> hotel minute the room became dirty
    this.cleaning = {};         // room -> hotel minute cleaning started
    this.repairQueue = [];      // [room, minute reported]
    this.repairActive = null;   // [room, minute started]
    this.handledMsgs = [];      // message ids already answered
    this.waiting = {};          // booking_id -> minute the guest started waiting
  }

  static async load() {
    const s = new State();
    if (existsSync(config.stateFile)) {
      const data = JSON.parse(await fs.readFile(config.stateFile, "utf8"));
      Object.assign(s, data);
    }
    return s;
  }

  async save() {
    await fs.writeFile(config.stateFile, JSON.stringify(this, null, 1));
  }
}

export class HotelAgent {
  constructor(api, state) {
    this.api = api;
    this.s = state;
    this.now = 0;          // current hotel minute
    this.rooms = [];
    this.bookings = {};    // booking_id -> booking
  }

  static async create() {
    return new HotelAgent(new HotelApi(), await State.load());
  }

  // ---------- helpers ----------
  touchTime(answer) {
    const m = hotelMinutes(answer?.hotel_time);
    if (m !== null) this.now = m;
  }

  async refreshRooms() {
    const data = await this.api.rooms();
    this.touchTime(data);
    this.rooms = listOf(data, "rooms");
  }

  async refreshBookings() {
    const data = await this.api.bookings();
    this.touchTime(data);
    const items = listOf(data, "bookings");
    this.bookings = Object.fromEntries(items.map((b) => [b.booking_id, b]));
  }

  // On startup, rooms that are already dirty must be known, not only ones we
  // see checkout for. Otherwise a room left dirty before we started is missed.
  async seedDirtyRooms() {
    await this.refreshRooms();
    for (const r of this.rooms) {
      if (r.clean === false && !r.occupied_by && !this.s.dirty[r.room]
          && !this.s.cleaning[r.room]) {
        this.s.dirty[r.room] = this.now;
        await log(`Startup: room ${r.room} is already dirty`);
      }
    }
  }

  // ---------- events ----------
  async pollEvents() {
    for (;;) {
      const answer = await this.api.events(this.s.cursor);
      this.touchTime(answer);
      const events = listOf(answer, "events");
      for (const ev of events) {
        await this.handleEvent(ev);
        this.s.cursor = ev.event_id;
      }
      await this.s.save();
      if (events.length < 50) break;
    }
  }

  async handleEvent(ev) {
    const { type, data = {} } = ev;

    switch (type) {
      case "guest.checked_out":
        this.s.dirty[data.room] = this.now;
        await log(`Room ${data.room} is dirty after checkout`);
        break;

      case "cleaning.finished":
        delete this.s.cleaning[data.room];
        delete this.s.dirty[data.room];
        await log(`Room ${data.room} cleaned`);
        break;

      case "repair.finished":
        if (this.s.repairActive && this.s.repairActive[0] === data.room) {
          this.s.repairActive = null;
        }
        await log(`Repair finished in room ${data.room}`);
        break;

      case "message.received":
        await this.handleMessage(data);
        break;

      case "guest.arrived":
        delete this.s.waiting[data.booking_id];
        await log(`Guest arrived for booking ${data.booking_id}`);
        break;

      case "notice":
        await log(`NOTICE (needs a human check): ${data.text ?? JSON.stringify(data)}`);
        break;

      case "booking.created":
      case "booking.changed":
      case "booking.cancelled":
        await this.refreshBookings();
        break;

      default:
        break;
    }
  }

  async handleMessage(data) {
    const mid = data.message_id;
    if (this.s.handledMsgs.includes(mid)) return;

    const { topics, escalate } = classifyMessage(data.text);

    if (topics.includes("room_problem")) {
      const room = this.bookings[data.booking_id]?.room;
      const queued = this.s.repairQueue.some(([r]) => r === room);
      if (room && !queued) this.s.repairQueue.push([room, this.now]);
    }

    try {
      await this.api.reply(mid, replyText(topics), topics, escalate);
      await log(`Replied to ${mid} topics=${topics.join(",")} escalate=${escalate}`);
    } catch (err) {
      // A repeat reply is refused by the system, so record the message as handled.
      await log(`Reply to ${mid} failed: ${err.message}`);
    }
    this.s.handledMsgs.push(mid);
  }

  // ---------- actions each pass ----------
  async placeGuests() {
    await this.refreshRooms();
    for (const b of Object.values(this.bookings)) {
      if (!["arriving", "waiting"].includes(b.status) || b.room) continue;

      // Comments can require step-free access even if the booking did not say so.
      if (b.comment && /ground floor|step.?free|wheelchair|lift/i.test(b.comment)) {
        b.step_free = true;
      }

      const room = chooseRoom(b, this.rooms);
      if (room) {
        try {
          await this.api.assign(b.booking_id, room);
          await log(`Assigned booking ${b.booking_id} to room ${room}`);
          const r = this.rooms.find((x) => x.room === room);
          if (r) Object.assign(r, { occupied_by: b.booking_id, clean: false });
          delete this.s.waiting[b.booking_id];
        } catch (err) {
          await log(`Assign failed for ${b.booking_id}: ${err.message}`);
        }
      } else {
        const start = this.s.waiting[b.booking_id] ?? this.now;
        this.s.waiting[b.booking_id] = start;
        if (this.now - start >= config.waitLimitMin) {
          await log(`No room for ${b.booking_id} after waiting; guest leaves`);
          delete this.s.waiting[b.booking_id];
        }
      }
    }
  }

  async sendCleaners() {
    const occupied = new Set(this.rooms.filter((r) => r.occupied_by).map((r) => r.room));
    const free = config.cleaners - Object.keys(this.s.cleaning).length;
    const oldestFirst = Object.keys(this.s.dirty)
      .sort((a, b) => this.s.dirty[a] - this.s.dirty[b]);
    const targets = nextCleaningTargets(
      oldestFirst, occupied, new Set(Object.keys(this.s.cleaning)), free);

    for (const room of targets) {
      try {
        await this.api.clean(room);
        this.s.cleaning[room] = this.now;
        await log(`Cleaner sent to room ${room}`);
      } catch (err) {
        await log(`Clean request failed for ${room}: ${err.message}`);
      }
    }
  }

  async sendRepair() {
    if (this.s.repairActive || this.s.repairQueue.length === 0) return;
    const [room] = this.s.repairQueue.shift();
    try {
      await this.api.repair(room);
      this.s.repairActive = [room, this.now];
      await log(`Repair person sent to room ${room}`);
    } catch (err) {
      await log(`Repair request failed for ${room}: ${err.message}`);
    }
  }

  async checkDeadlines() {
    for (const [room, since] of Object.entries(this.s.dirty)) {
      if (this.now - since >= config.cleanDeadlineMin) {
        await log(`DEADLINE MISSED: room ${room} not cleaned in 4 hours`);
      }
    }
    for (const [room, since] of this.s.repairQueue) {
      if (this.now - since >= config.repairDeadlineMin) {
        await log(`DEADLINE MISSED: repair for room ${room} is late`);
      }
    }
  }

  // ---------- main loop ----------
  async run() {
    await log("Day starting");
    await this.seedDirtyRooms();

    for (;;) {
      const status = await this.api.status();
      this.touchTime(status);
      if (status.finished === true || status.status === "finished") {
        await log("Day finished");
        break;
      }
      try {
        await this.pollEvents();
        await this.refreshBookings();
        await this.placeGuests();
        await this.sendCleaners();
        await this.sendRepair();
        await this.checkDeadlines();
      } catch (err) {
        if (err instanceof ApiError) {
          await log(`API error this pass, will retry: ${err.message}`);
        } else {
          throw err;
        }
      }
      await this.s.save();
      await sleep(config.loopMs);
    }
  }
}

// Run only when this file is started directly, not when tests import it.
// pathToFileURL handles Windows paths (D:\...) correctly; a plain string
// prefix does not, which made the agent exit silently on Windows.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const agent = await HotelAgent.create();
    await agent.run();
  } catch (err) {
    console.error(`Could not start: ${err.message}`);
    process.exit(1);
  }
}
