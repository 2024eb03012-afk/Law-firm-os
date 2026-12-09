-- Add Google Gemini model pricing rows so ai_runs and ai_usage calculate costs
-- cleanly when users switch to Gemini in AI Command Center.
insert into public.ai_model_pricing (
  model,
  provider,
  input_per_mtok,
  output_per_mtok,
  cache_read_per_mtok,
  cache_write_per_mtok,
  active
)
values
  ('gemini-3-flash-preview', 'gemini', 0.5000, 3.0000, 0.0500, 0.0000, true),
  ('gemini-2.5-flash', 'gemini', 0.3000, 2.5000, 0.0300, 0.0000, true)
on conflict (model) do update
  set provider = excluded.provider,
      input_per_mtok = excluded.input_per_mtok,
      output_per_mtok = excluded.output_per_mtok,
      cache_read_per_mtok = excluded.cache_read_per_mtok,
      cache_write_per_mtok = excluded.cache_write_per_mtok,
      active = true;
