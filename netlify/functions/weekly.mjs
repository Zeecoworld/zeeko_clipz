// Scheduled realtime refresh: every 3 hours, kick the background function
// (scheduled functions have a short time limit, so this only triggers it).
// Manual refresh from the Ideas tab bypasses the freshness guard.
export default async () => {
  const base = process.env.URL || process.env.DEPLOY_URL;
  await fetch(`${base}/.netlify/functions/refresh-background`, { method: "POST" });
};
export const config = { schedule: "0 */3 * * *" }; // every 3 hours, UTC
