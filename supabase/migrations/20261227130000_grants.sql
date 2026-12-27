-- New Supabase projects don't grant table access to the API roles by default.
-- Guests may read the public tables (row-level rules above still apply);
-- the secret tables stay closed.
grant usage on schema public to anon, authenticated;
grant select on
  public.events, public.attendees, public.expenses, public.expense_optouts,
  public.receipts, public.paid_marks
  to anon, authenticated;
