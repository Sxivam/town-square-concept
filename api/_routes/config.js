// GET /api/config -> { mode, claude, ig, pay, brief }   ig: "live" | "mock" | "off" (Instagram connect)
import { route } from '../_lib/http.js';
import { readPay, readBrief, dbMode, claudeMode } from '../_lib/config.js';
import { igMode } from '../_lib/igapi.js';

export default route({
  GET: async () => ({
    mode: dbMode(),
    claude: claudeMode(),
    ig: igMode(),
    pay: readPay(),
    brief: readBrief(), // null until data/ugc-brief.json is published
  }),
});
