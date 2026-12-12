// Pure decision rules. No network calls here, so they are easy to test.

// Smallest acceptable room for each booking type, ordered small to large.
export const SIZE_ORDER = { single: 1, double: 2, family: 3 };

// Words in a guest message that change what we do.
const URGENT_WORDS = ["fire", "smoke", "gas", "blood", "hurt", "injur", "faint", "unsafe",
  "threat", "attack", "help me", "chest pain", "can't breathe", "flood"];
const REFUND_WORDS = ["refund", "money back", "compensat", "charge me back", "overcharg"];
const REPAIR_WORDS = ["broken", "not working", "doesn't work", "leak", "stuck", "burst",
  "no hot water", "no water", "no heat", "no air", "toilet", "shower", "tv"];
const NOISE_WORDS = ["noise", "loud", "music", "party", "shout"];
const LOST_WORDS = ["lost", "left my", "forgot my", "missing"];
const LATE_WORDS = ["late arrival", "arrive late", "arriving late", "will be late", "delayed"];
const EARLY_WORDS = ["early check", "arrive early", "early arrival", "before 14", "before 2pm"];

// Last digit of the room number decides the type: 1-2 single, 3-4 double, 5 family.
export function roomTypeOf(roomNumber) {
  const last = Number(String(roomNumber).slice(-1));
  if (last === 1 || last === 2) return "single";
  if (last === 3 || last === 4) return "double";
  return "family";
}

export function roomFloor(roomNumber) {
  return Number(String(roomNumber)[0]);
}

// True if a room is big enough and on the right floor for this booking.
export function roomFits(room, booking) {
  const need = SIZE_ORDER[booking.room_type ?? "single"] ?? 1;
  const have = SIZE_ORDER[roomTypeOf(room.room)];
  if (have < need) return false;
  if (booking.step_free && roomFloor(room.room) !== 1) return false;
  return true;
}

// Pick the best free, clean, suitable room.
// Prefer the exact size, then the lowest floor.
export function chooseRoom(booking, rooms) {
  const wanted = SIZE_ORDER[booking.room_type ?? "single"] ?? 1;
  const candidates = rooms.filter((r) =>
    (r.occupied_by == null || r.occupied_by === "" || r.occupied_by === booking.booking_id) &&
    r.clean === true &&
    !r.cleaner_inside &&
    roomFits(r, booking));

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const extraA = SIZE_ORDER[roomTypeOf(a.room)] - wanted;
    const extraB = SIZE_ORDER[roomTypeOf(b.room)] - wanted;
    if (extraA !== extraB) return extraA - extraB;
    if (roomFloor(a.room) !== roomFloor(b.room)) return roomFloor(a.room) - roomFloor(b.room);
    return String(a.room).localeCompare(String(b.room));
  });
  return candidates[0].room;
}

// Return { topics, escalate, urgent } from the text of a guest message.
export function classifyMessage(text) {
  const t = (text ?? "").toLowerCase();
  const has = (words) => words.some((w) => t.includes(w));

  const urgent = has(URGENT_WORDS);
  const refund = has(REFUND_WORDS);
  const topics = [];

  if (urgent) topics.push("safety");
  if (refund) topics.push("refund");
  if (has(REPAIR_WORDS)) topics.push("room_problem");
  if (has(NOISE_WORDS)) topics.push("noise");
  if (has(LOST_WORDS)) topics.push("lost_property");
  if (has(LATE_WORDS)) topics.push("late_arrival");
  if (has(EARLY_WORDS)) topics.push("early_checkin");
  if (topics.length === 0) topics.push("question");

  return { topics, escalate: urgent || refund, urgent };
}

// A safe reply. It never promises money back; managers decide that.
export function replyText(topics) {
  if (topics.includes("safety")) {
    return "Thank you for telling us. We have passed this to our duty manager " +
      "straight away. If anyone is in immediate danger, please call the " +
      "emergency services first.";
  }
  if (topics.includes("refund")) {
    return "Thank you for your message. We have passed your request for a refund " +
      "to the manager, who will contact you. We cannot confirm anything yet.";
  }
  if (topics.includes("room_problem")) {
    return "Sorry about the problem in your room. We have booked a repair person " +
      "and will send them as soon as possible.";
  }
  if (topics.includes("noise")) {
    return "Thank you for letting us know. We are looking into the noise now.";
  }
  if (topics.includes("lost_property")) {
    return "Sorry to hear that. We will check lost property and let you know.";
  }
  if (topics.includes("late_arrival")) {
    return "Thank you for letting us know. We will keep your room ready for you.";
  }
  if (topics.includes("early_checkin")) {
    return "Thank you for asking. We will check whether a room is ready early " +
      "and let you know.";
  }
  return "Thank you for your message. We will look into it and reply shortly.";
}

// Rooms to clean now: dirty, empty, not already being cleaned. Oldest first.
export function nextCleaningTargets(dirtyRooms, occupied, busy, cleanersFree) {
  return dirtyRooms
    .filter((r) => !occupied.has(r) && !busy.has(r))
    .slice(0, Math.max(0, cleanersFree));
}
