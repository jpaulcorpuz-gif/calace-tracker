-- New palette (teal #0F766E, mint #D1FAE5, amber) in the Packet and Welcome Letter email templates.
update public.email_templates set body_html = replace(replace(replace(replace(replace(replace(body_html,
  '#2CC990', '#0F766E'), '#2cc990', '#0F766E'), '#E3F7EF', '#D1FAE5'), '#e3f7ef', '#D1FAE5'), '#164E45', '#0F766E'), '#FFF1C2', '#FEF3C7')
where id in (9, 10);
