import {loginResponse, readLoginFields} from '../lib/studio-auth.mjs';

export async function POST(request) {
  const fields = await readLoginFields(request);
  return loginResponse(request, fields);
}

export function GET() {
  return new Response(null, {status: 405, headers: {Allow: 'POST'}});
}
