-- ============================================================
-- Image Generator v2.0 — add 7 A+ Content image slots.
-- Engine now produces 15 images: 8 gallery + 7 A+ (image-only,
-- no listing copy). Legacy slots kept valid.
-- ============================================================
set search_path = ecomm_engine, public;

alter table ecomm_engine.generated_images
  drop constraint if exists generated_images_slot_check;

alter table ecomm_engine.generated_images
  add constraint generated_images_slot_check check (
    slot in (
      -- Gallery Flow — 8 slots
      'hero','customer_problem','product_solution','use_cases',
      'ease_of_use','technical_features','dimensions','brand_trust',
      -- A+ Content Flow — 7 image slots (v2.0)
      'aplus_hero_banner','aplus_problem_solution','aplus_key_benefits',
      'aplus_real_life','aplus_technical','aplus_ease','aplus_brand_trust',
      -- legacy 6-slot (v1.1)
      'lifestyle_1','lifestyle_2','lifestyle_3','feature_infographic','trust_slide'
    )
  );

insert into ecomm_engine.settings (key, value) values
  ('engine_mode', '"image_generator"'),
  ('image_slot_count', to_jsonb(15)),
  ('master_prompt_version', '"omniecom-master-2.0"')
on conflict (key) do update set value = excluded.value;
