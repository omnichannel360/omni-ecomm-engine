-- ============================================================
-- Gallery Flow — expand image slots from 6 → 8 semantic slots
-- New: hero, customer_problem, product_solution, use_cases,
--      ease_of_use, technical_features, dimensions, brand_trust
-- Legacy 6-slot values kept so existing rows stay valid.
-- ============================================================
set search_path = ecomm_engine, public;

alter table ecomm_engine.generated_images
  drop constraint if exists generated_images_slot_check;

alter table ecomm_engine.generated_images
  add constraint generated_images_slot_check check (
    slot in (
      -- Gallery Flow (v1.2)
      'hero','customer_problem','product_solution','use_cases',
      'ease_of_use','technical_features','dimensions','brand_trust',
      -- legacy 6-slot (v1.1) — kept for old SKUs
      'lifestyle_1','lifestyle_2','lifestyle_3','feature_infographic','trust_slide'
    )
  );

insert into ecomm_engine.settings (key, value) values
  ('gallery_flow_version', to_jsonb(2)),
  ('gallery_slot_count', to_jsonb(8))
on conflict (key) do update set value = excluded.value;
