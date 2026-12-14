// POST /api/ig/disconnect (x-creator-token) -> {connected:false, removed}
// Deletes the stored (encrypted) Facebook token and the synced reel pool. Reels already used in an intake stay with that intake.
// To revoke the app on Meta's side too: Facebook > Settings & privacy > Settings > Business integrations (or Apps and websites).
import { route } from '../../_lib/http.js';
import { getDb } from '../../_lib/db.js';
import { requireCreator } from '../../_lib/auth.js';
import { disconnect } from '../../_lib/igstore.js';

export default route({
  POST: async (req) => {
    const db = await getDb();
    const creator = await requireCreator(req, db);
    const removed = await disconnect(db, creator);
    return { connected: false, removed };
  },
});
