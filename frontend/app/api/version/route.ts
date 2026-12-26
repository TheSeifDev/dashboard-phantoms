export async function GET() {
  return Response.json(
    {
      app: 'PHANTOMS',
      runtime: 'nextjs',
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || 'local',
      env: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
