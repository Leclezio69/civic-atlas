import {sessionResponse} from '../lib/studio-auth.mjs';

export function GET(request) {
  return sessionResponse(request);
}
