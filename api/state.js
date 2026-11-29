// Vercel Serverless Function – שומר את כל הנתונים ב-Upstash Redis
// משתני סביבה (נוצרים אוטומטית כשמחברים Upstash Redis דרך Vercel → Storage):
// KV_REST_API_URL + KV_REST_API_TOKEN  (או UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const DATA_KEY = 'poker-debts:data';
const VER_KEY = 'poker-debts:ver';

// שמירה רק אם אף אחד אחר לא עדכן בינתיים (מונע דריסת נתונים)
const SCRIPT = `
local v = tonumber(redis.call('GET', KEYS[2]) or '0')
if v ~= tonumber(ARGV[1]) then return {0, v} end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], v + 1)
return {1, v + 1}
`;

async function redis(cmd) {
  const r = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

async function current() {
  const [d, v] = await redis(['MGET', DATA_KEY, VER_KEY]);
  return { v: Number(v || 0), data: d ? JSON.parse(d) : null };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(500).json({ error: 'Redis לא מחובר לפרויקט' });

  try {
    if (req.method === 'GET') return res.status(200).json(await current());

    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') body = JSON.parse(body || '{}');
      const { baseV, data } = body || {};
      if (typeof baseV !== 'number' || !data || !Array.isArray(data.players) || !Array.isArray(data.debts)) {
        return res.status(400).json({ error: 'נתונים לא תקינים' });
      }
      const json = JSON.stringify(data);
      if (json.length > 900000) return res.status(413).json({ error: 'יותר מדי נתונים' });

      const [ok, v] = await redis(['EVAL', SCRIPT, '2', DATA_KEY, VER_KEY, String(baseV), json]);
      if (Number(ok) === 1) return res.status(200).json({ v: Number(v) });
      return res.status(409).json(await current());
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: 'שגיאת שרת: ' + e.message });
  }
};
