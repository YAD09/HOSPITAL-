import { Request, Response, NextFunction } from 'express';
import { and, eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { organizationMembers, organizations, profiles } from '../db/schema.ts';
import { getOrCreateProfileAndMembership } from '../db/seed.ts';

export type StaffRole = 'super_admin' | 'hospital_admin' | 'receptionist' | 'doctor';

export interface AuthContext {
  firebaseUid: string;
  profileId: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  isSuperAdmin: boolean;
}

export interface TenantContext {
  organizationId: string;
  role: StaffRole;
  membershipId: string | null;
}

export interface AuthRequest extends Request {
  auth?: AuthContext;
  tenant?: TenantContext;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ error: 'Missing authentication token' });
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email || `${decoded.uid}@queuecare.local`;
    const fullName = decoded.name || email.split('@')[0];

    const profile = await getOrCreateProfileAndMembership(
      decoded.uid,
      email,
      fullName,
      decoded.picture
    );

    req.auth = {
      firebaseUid: decoded.uid,
      profileId: profile.id,
      email: profile.email,
      fullName: profile.fullName,
      avatarUrl: profile.avatarUrl,
      isSuperAdmin: profile.isSuperAdmin,
    };

    next();
  } catch (err) {
    console.error('Firebase token verification failed:', err);
    return res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
};

export const requireSuperAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.auth?.isSuperAdmin) {
    return res.status(403).json({ error: 'Super Admin access required' });
  }
  next();
};

export const requireTenantAccess = (allowedRoles?: StaffRole[]) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const headerOrgId =
      (req.headers['x-organization-id'] as string) ||
      (req.query.organizationId as string) ||
      (req.params.organizationId as string);

    try {
      let organizationId = headerOrgId;
      let role: StaffRole | null = null;
      let membershipId: string | null = null;

      if (!organizationId) {
        // Resolve user's first active organization membership
        const [member] = await db
          .select()
          .from(organizationMembers)
          .where(
            and(
              eq(organizationMembers.profileId, req.auth.profileId),
              eq(organizationMembers.isActive, true)
            )
          )
          .limit(1);

        if (member) {
          organizationId = member.organizationId;
          role = member.role as StaffRole;
          membershipId = member.id;
        } else if (req.auth.isSuperAdmin) {
          const [firstOrg] = await db.select().from(organizations).limit(1);
          if (firstOrg) {
            organizationId = firstOrg.id;
            role = 'super_admin';
          }
        }
      } else {
        // Strictly validate user belongs to requested organizationId (tenant isolation!)
        const [member] = await db
          .select()
          .from(organizationMembers)
          .where(
            and(
              eq(organizationMembers.organizationId, organizationId),
              eq(organizationMembers.profileId, req.auth.profileId),
              eq(organizationMembers.isActive, true)
            )
          )
          .limit(1);

        if (member) {
          role = member.role as StaffRole;
          membershipId = member.id;
        } else if (req.auth.isSuperAdmin) {
          const [orgExists] = await db
            .select({ id: organizations.id })
            .from(organizations)
            .where(eq(organizations.id, organizationId))
            .limit(1);
          if (orgExists) {
            role = 'super_admin';
          }
        }
      }

      if (!organizationId || !role) {
        return res.status(403).json({ error: 'Access denied to this hospital organization' });
      }

      // Check organization status (suspended orgs blocked for non-super-admins)
      const [org] = await db
        .select({ status: organizations.status })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      if (!org) {
        return res.status(404).json({ error: 'Organization not found' });
      }
      if (
        (org.status === 'suspended' || org.status === 'inactive') &&
        !req.auth.isSuperAdmin
      ) {
        return res.status(403).json({
          error: 'This hospital account is currently suspended. Please contact QueueCare support.',
        });
      }

      // Enforce RBAC role check (super_admin inherits full administrative capabilities)
      const effectiveRole: StaffRole = req.auth.isSuperAdmin ? 'super_admin' : role;
      if (
        allowedRoles &&
        allowedRoles.length > 0 &&
        effectiveRole !== 'super_admin' &&
        !allowedRoles.includes(effectiveRole)
      ) {
        return res.status(403).json({ error: 'Insufficient permissions for this action' });
      }

      req.tenant = {
        organizationId,
        role: effectiveRole,
        membershipId,
      };
      next();
    } catch (err) {
      console.error('Tenant authorization error:', err);
      return res.status(500).json({ error: 'Failed to verify organization access' });
    }
  };
};
