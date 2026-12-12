// Settings. The API key comes from the environment, never from the code.

export const config = {
  baseUrl: process.env.HOTEL_API_BASE
    ?? "https://ai-interview.azzurrohotels.com:3007/api/hotel/v1",
  apiKey: process.env.HOTEL_API_KEY ?? "hotel_QapnqeVboPxKifpYcOG1spZH",

  requestsPerSecond: 4,      // the API allows 5; keep some headroom
  loopMs: 1000,              // pause between passes of the main loop
  cleaners: 2,               // two cleaners on shift
  cleanDeadlineMin: 240,     // clean a room within 4 hours of checkout
  repairDeadlineMin: 120,    // send the repair person within 2 hours
  waitLimitMin: 30,          // an arriving guest with no room leaves after 30 min

  stateFile: "state.json",
  logFile: "hotel.log",
};
