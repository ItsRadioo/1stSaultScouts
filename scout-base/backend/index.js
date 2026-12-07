import { onRequest } from 'firebase-functions/v2/https';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import QRCode from 'qrcode';
import { apply, blank, sections, today } from './inventory.js';

initializeApp();
const db = getFirestore();
const register = db.collection('private').doc('inventory');
const origin = 'https://1stsaultscouts.ca';
const allowedOrigins = [origin, 'https://www.1stsaultscouts.ca'];

function inventory(snapshot) {
  const stored = snapshot.data();
  return stored ? { state: JSON.parse(stored.data), revision: stored.revision } : { state: blank(), revision: 0 };
}

export const scoutBase = onRequest({ region:'northamerica-northeast1', cors: allowedOrigins, maxInstances: 3 }, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!allowedOrigins.includes(req.get('origin'))) return res.status(403).json({error:'Invalid request origin.'});
  const token = req.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  let identity;
  try { if (token) identity = await getAuth().verifyIdToken(token, true); }
  catch { return res.status(401).json({error:'Sign in again to access Scout Base.'}); }
  if (!identity?.email_verified || identity.firebase?.sign_in_provider !== 'google.com') {
    return res.status(401).json({error:'Sign in with Google to access Scout Base.'});
  }
  try {
    const member = (await db.collection('members').doc(identity.email.toLowerCase()).get()).data();
    if (!member || !['admin','scouter'].includes(member.role)) {
      return res.status(403).json({error:'This Google account needs access from a Scout Base administrator.'});
    }
    const user = {name: identity.name || identity.email, admin: member.role === 'admin'};
    const day = today();
    if (req.method === 'GET' && req.path === '/api/state') return res.json({...inventory(await register.get()), user, day, sections});
    if (req.method === 'GET' && req.path === '/api/label') {
      const item = inventory(await register.get()).state.items.find(entry => entry.id === req.query.id);
      if (!item) return res.status(404).json({error:'Equipment item was not found.'});
      const link = new URL('/scout-base/', origin);
      link.searchParams.set('gear', item.code);
      return res.type('image/svg+xml').send(await QRCode.toString(link.href, {type:'svg'}));
    }
    if (req.method !== 'POST' || req.path !== '/api/action') return res.status(404).json({error:'Page not found.'});
    if (!req.is('application/json')) return res.status(415).json({error:'Expected JSON.'});
    if (req.rawBody.length > 400000) return res.status(413).json({error:'This submission is too large.'});
    const command = req.body;
    const result = await db.runTransaction(async transaction => {
      const {state, revision} = inventory(await transaction.get(register));
      if (command?.revision !== revision) return { status:409, error:'Someone updated the inventory. Review the latest records and try again.' };
      try { apply(state, command.kind, command.data || {}, user, day); }
      catch (error) { return { status:400, error:error.message }; }
      const data = JSON.stringify(state);
      if (Buffer.byteLength(data) > 950000) return { status:413, error:'The inventory is full. Export a backup and contact the administrator.' };
      transaction.set(register, {data, revision:revision + 1});
      return { state, revision:revision + 1, user, day, sections };
    });
    return result.error ? res.status(result.status).json({error:result.error}) : res.json(result);
  } catch (error) {
    console.error(error);
    return res.status(500).json({error:'Scout Base could not process the request. Try again shortly.'});
  }
});
