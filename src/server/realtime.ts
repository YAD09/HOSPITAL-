import type { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { and, eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { organizationMembers, profiles } from '../db/schema.ts';

interface ClientMeta {
  ws: WebSocket;
  orgRooms: Set<string>;
  tokenRooms: Set<string>;
}

const clients = new Set<ClientMeta>();
const orgRooms = new Map<string, Set<ClientMeta>>();
const tokenRooms = new Map<string, Set<ClientMeta>>();

function joinRoom(map: Map<string, Set<ClientMeta>>, roomId: string, client: ClientMeta, tracker: Set<string>) {
  let set = map.get(roomId);
  if (!set) {
    set = new Set();
    map.set(roomId, set);
  }
  set.add(client);
  tracker.add(roomId);
}

function cleanupClient(client: ClientMeta) {
  for (const orgId of client.orgRooms) {
    const set = orgRooms.get(orgId);
    if (set) {
      set.delete(client);
      if (set.size === 0) orgRooms.delete(orgId);
    }
  }
  for (const secret of client.tokenRooms) {
    const set = tokenRooms.get(secret);
    if (set) {
      set.delete(client);
      if (set.size === 0) tokenRooms.delete(secret);
    }
  }
  clients.delete(client);
}

export function attachWebSocketServer(httpServer: HttpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (ws) => {
    const meta: ClientMeta = {
      ws,
      orgRooms: new Set(),
      tokenRooms: new Set(),
    };
    clients.add(meta);

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg?.type === 'subscribe:token' && typeof msg.trackingSecret === 'string') {
          const secret = msg.trackingSecret.trim();
          if (secret.length >= 8 && secret.length <= 128) {
            joinRoom(tokenRooms, secret, meta, meta.tokenRooms);
            ws.send(JSON.stringify({ type: 'subscribed', room: 'token' }));
          }
          return;
        }

        if (
          msg?.type === 'subscribe:org' &&
          typeof msg.organizationId === 'string' &&
          typeof msg.idToken === 'string'
        ) {
          const decoded = await adminAuth.verifyIdToken(msg.idToken);
          const [profile] = await db
            .select()
            .from(profiles)
            .where(eq(profiles.firebaseUid, decoded.uid))
            .limit(1);

          if (!profile) {
            ws.send(JSON.stringify({ type: 'error', message: 'Unauthorized' }));
            return;
          }

          let allowed = profile.isSuperAdmin;
          if (!allowed) {
            const [member] = await db
              .select({ id: organizationMembers.id })
              .from(organizationMembers)
              .where(
                and(
                  eq(organizationMembers.organizationId, msg.organizationId),
                  eq(organizationMembers.profileId, profile.id),
                  eq(organizationMembers.isActive, true)
                )
              )
              .limit(1);
            allowed = Boolean(member);
          }

          if (!allowed) {
            ws.send(JSON.stringify({ type: 'error', message: 'Forbidden organization room' }));
            return;
          }

          joinRoom(orgRooms, msg.organizationId, meta, meta.orgRooms);
          ws.send(JSON.stringify({ type: 'subscribed', room: 'org', organizationId: msg.organizationId }));
        }
      } catch {
        // Ignore malformed messages
      }
    });

    ws.on('close', () => cleanupClient(meta));
    ws.on('error', () => cleanupClient(meta));
  });

  // Periodic ping to keep proxies/connections healthy
  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.ping();
      }
    }
  }, 30000);

  wss.on('close', () => clearInterval(heartbeat));
  return wss;
}

export function broadcastOrgEvent(organizationId: string, payload: Record<string, unknown>) {
  const set = orgRooms.get(organizationId);
  if (!set || set.size === 0) return;
  const serialized = JSON.stringify({ ...payload, ts: Date.now() });
  for (const client of set) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

export function broadcastTokenEvent(trackingSecret: string, payload: Record<string, unknown>) {
  const set = tokenRooms.get(trackingSecret);
  if (!set || set.size === 0) return;
  const serialized = JSON.stringify({ ...payload, ts: Date.now() });
  for (const client of set) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}
