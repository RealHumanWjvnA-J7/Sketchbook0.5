const { onSchedule } = require('firebase-functions/v2/scheduler');
const admin = require('firebase-admin');

admin.initializeApp();

/**
 * Daily reset at 2400 PST.
 *
 * Clears chat + transient lobby / presence / voice state. This cannot restart
 * Firebase infrastructure; it resets server data. Accounts, admins and bans
 * are intentionally not wiped.
 */
exports.dailyReset = onSchedule(
  {
    schedule: '0 0 * * *',
    timeZone: 'Etc/GMT+8', // fixed PST, not PDT
  },
  async () => {
    const db = admin.database();
    await Promise.all([
      db.ref('chat').remove(),
      db.ref('presence').remove(),
      db.ref('lobbies').remove(),
      db.ref('voice').remove(),
      db.ref('moderation').remove(),
      db.ref('vehicleRequests').remove(),
      db.ref('vehicleTransfers').remove(),
    ]);
  }
);
