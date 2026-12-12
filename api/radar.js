import { radar } from '../lib/analyze.mjs';

export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET.' } });
  }
  try {
    const result = await radar();
    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
    res.status(200).json(result);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({
      ok: false,
      error: { code: 'RADAR_UNAVAILABLE', message: 'The live pool feed is busy. Try again in a moment.' },
    });
  }
}
