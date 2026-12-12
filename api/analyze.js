import { analyze, AnalyzeError } from '../lib/analyze.mjs';

export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET.' } });
  }
  const input =
    (Array.isArray(req.query.mint) ? req.query.mint[0] : req.query.mint) ||
    (Array.isArray(req.query.query) ? req.query.query[0] : req.query.query) ||
    '';
  if (String(input).length > 100) {
    return res.status(400).json({ ok: false, error: { code: 'BAD_INPUT', message: 'Input is too long.' } });
  }
  try {
    const result = await analyze(input);
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    res.status(200).json(result);
  } catch (error) {
    const status = error instanceof AnalyzeError ? error.status : 500;
    const code = error instanceof AnalyzeError ? error.code : 'INTERNAL_ERROR';
    const message =
      error instanceof AnalyzeError ? error.message : 'Unable to analyze this token right now.';
    res.setHeader('Cache-Control', 'no-store');
    res.status(status).json({ ok: false, error: { code, message } });
  }
}
