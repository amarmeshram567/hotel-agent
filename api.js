// Thin client for the hotel API. Built-in fetch (Node 18+). Rate-limited.

import { config } from "./config.js";

export class ApiError extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class HotelApi {
  constructor({ key = config.apiKey, base = config.baseUrl, rps = config.requestsPerSecond } = {}) {
    if (!key) {
      throw new Error("Set HOTEL_API_KEY in your environment first.");
    }
    this.key = key;
    this.base = base;
    this.minGap = 1000 / rps;
    this.last = 0;
  }

  async #wait() {
    const gap = Date.now() - this.last;
    if (gap < this.minGap) {
      await sleep(this.minGap - gap);
    }
    this.last = Date.now();
  }

  async #call(method, path, body, retries = 3) {
    const headers = {
      Authorization: `Bearer ${this.key}`,
      Accept: "application/json",
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    for (let attempt = 0; attempt < retries; attempt++) {
      await this.#wait();
      let res;
      try {
        res = await fetch(this.base + path, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(20000),
        });
      } catch {
        await sleep(2 ** attempt * 1000);
        continue;
      }

      const text = await res.text();
      if (res.ok) {
        return text ? JSON.parse(text) : {};
      }
      // 4xx means our request is wrong; retrying will not help (except 429)
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        throw new ApiError(`${method} ${path} -> ${res.status}: ${text}`);
      }
      await sleep(2 ** attempt * 1000);
    }
    throw new ApiError(`${method} ${path} failed after ${retries} tries`);
  }

  // reads
  status() { return this.#call("GET", "/status"); }
  rooms() { return this.#call("GET", "/rooms"); }
  bookings() { return this.#call("GET", "/bookings"); }
  events(after) { return this.#call("GET", `/events?after=${encodeURIComponent(after)}`); }

  // actions
  assign(bookingId, room) { return this.#call("POST", "/assign", { booking_id: bookingId, room }); }
  clean(room) { return this.#call("POST", "/clean", { room }); }
  repair(room) { return this.#call("POST", "/repair", { room }); }
  reply(messageId, text, topics, escalate) {
    return this.#call("POST", "/reply", { message_id: messageId, text, topics, escalate });
  }
}
