// Offline tests for the decision rules. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chooseRoom, classifyMessage, replyText, nextCleaningTargets, roomTypeOf,
} from "../rules.js";
import { hotelMinutes } from "../agent.js";

const room = (num, { occupied = null, clean = true, cleaner = false } = {}) =>
  ({ room: num, occupied_by: occupied, clean, cleaner_inside: cleaner });

test("room numbers give the right type", () => {
  assert.equal(roomTypeOf(101), "single");
  assert.equal(roomTypeOf(302), "single");
  assert.equal(roomTypeOf(303), "double");
  assert.equal(roomTypeOf(304), "double");
  assert.equal(roomTypeOf(305), "family");
});

test("exact size is preferred over a bigger room", () => {
  const rooms = [room(405), room(303)];
  assert.equal(chooseRoom({ booking_id: "b1", room_type: "double" }, rooms), 303);
});

test("never gives a smaller room than booked", () => {
  assert.equal(chooseRoom({ booking_id: "b1", room_type: "family" }, [room(303)]), null);
});

test("step-free guests must be on floor 1", () => {
  const rooms = [room(304), room(101)];
  assert.equal(
    chooseRoom({ booking_id: "b1", room_type: "single", step_free: true }, rooms), 101);
});

test("dirty, occupied and cleaner-occupied rooms are skipped", () => {
  const rooms = [room(101, { clean: false }), room(102, { occupied: "x" }),
    room(103, { cleaner: true }), room(104)];
  assert.equal(chooseRoom({ booking_id: "b1", room_type: "single" }, rooms), 104);
});

test("safety message escalates", () => {
  const r = classifyMessage("There is smoke in the corridor");
  assert.ok(r.topics.includes("safety"));
  assert.equal(r.escalate, true);
});

test("refund message escalates and the reply never promises money", () => {
  const r = classifyMessage("I want my money back");
  assert.ok(r.topics.includes("refund"));
  assert.equal(r.escalate, true);
  assert.ok(!replyText(r.topics).toLowerCase().includes("will refund"));
});

test("plain question does not escalate", () => {
  const r = classifyMessage("What time is breakfast?");
  assert.deepEqual(r.topics, ["question"]);
  assert.equal(r.escalate, false);
});

test("broken shower is a room problem", () => {
  const r = classifyMessage("The shower is broken");
  assert.ok(r.topics.includes("room_problem"));
  assert.equal(r.escalate, false);
});

test("cleaning skips occupied and busy rooms", () => {
  const targets = nextCleaningTargets(
    ["101", "102", "103"], new Set(["102"]), new Set(["101"]), 2);
  assert.deepEqual(targets, ["103"]);
});

test("hotel time parses HH:MM", () => {
  assert.equal(hotelMinutes("06:53"), 6 * 60 + 53);
  assert.equal(hotelMinutes(null), null);
});
