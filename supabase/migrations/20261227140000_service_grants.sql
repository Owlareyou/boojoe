-- The upload-receipt function runs as service_role. It needs to look up
-- expenses and to add/remove receipt rows; nothing more.
grant usage on schema public to service_role;
grant select on public.expenses to service_role;
grant select, insert, delete on public.receipts to service_role;
grant execute on function public.check_code(text, text) to service_role;
