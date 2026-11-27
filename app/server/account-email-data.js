export const ACCOUNT_EMAIL_TABLES=Object.freeze(['account_email_codes','account_email_limits','account_email_undo','account_backup_emails']);
export const ACCOUNT_EMAIL_PRIVATE_TABLES=Object.freeze(ACCOUNT_EMAIL_TABLES.filter(t=>t!=='account_backup_emails'));

// Reservation predicate for undo alias r; bind the request time to ?.
// Returning to the old primary lifts its reservation, not its undo validity.
export const ACTIVE_EMAIL_RESERVATION="r.expires_at>? AND EXISTS(SELECT 1 FROM users reservation_owner WHERE reservation_owner.user_id=r.user_id AND reservation_owner.email<>r.old_email)";
