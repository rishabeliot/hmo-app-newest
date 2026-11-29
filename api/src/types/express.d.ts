declare namespace Express {
  interface Request {
    /** Customer session (hmo_jwt). platform_role is read from the DB, never from the token. */
    user?: { user_id: string; platform_role: 'user' | 'hmo_admin' };
    /** Staff session (hmo_staff_jwt), resolved from the DB on every request. */
    staff?: import('../auth/permissions').StaffAccess;
    /** Event the current staff request was authorised against (set by requirePermission). */
    eventId?: string;
  }
}
