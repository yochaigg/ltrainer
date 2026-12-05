-- Local development seed data. Run: npm run db:seed
-- (Then open Calendar and tap "Generate next 8 weeks".)
DELETE FROM credit_events; DELETE FROM waitlist; DELETE FROM bookings; DELETE FROM sessions;
DELETE FROM recurring_rules; DELETE FROM health_declarations; DELETE FROM client_products;
DELETE FROM promotions; DELETE FROM price_history; DELETE FROM products; DELETE FROM session_types; DELETE FROM clients;

INSERT INTO session_types (id, name, kind, duration_min, default_capacity, color) VALUES
  ('st-func', 'Funcional grupal', 'group', 60, 8, '#7aa2ff'),
  ('st-pt',   'Personal 1:1',     'one_on_one', 60, 1, '#ff9f6b');

INSERT INTO products (id, type, name, sessions_included, price_cents, valid_days, applies_to) VALUES
  ('pr-8',   'pack',    'Pack 8 clases grupales', 8, 280000, 30, 'group'),
  ('pr-mes', 'monthly', 'Mensual libre',       NULL, 390000, 30, 'group'),
  ('pr-pt4', 'pack',    'Pack 4 personales',      4, 360000, 45, 'one_on_one');

INSERT INTO promotions (id, name, code, kind, value, product_id, valid_from, valid_until, max_uses) VALUES
  ('promo-verano', 'Verano', 'VERANO26', 'percent', 15, NULL, NULL, NULL, 20);

INSERT INTO clients (id, full_name, phone, email, instagram_handle, goals, injuries, status, alert_days) VALUES
  ('c-ana',    'Ana Pérez',        '+59899111001', 'ana@example.com',    'ana.fit', 'Bajar 5 kg', NULL, 'active', 7),
  ('c-bruno',  'Bruno Silva',      '+59899111002', NULL,                  NULL,      'Fuerza', 'Rodilla derecha (menisco)', 'active', 7),
  ('c-carla',  'Carla Rodríguez',  '+59899111003', 'carla@example.com',  NULL,      NULL, NULL, 'active', 10),
  ('c-diego',  'Diego Fernández',  '+59899111004', NULL,                  'diegof',  'Correr 10K', NULL, 'active', 7),
  ('c-eli',    'Elisa Gómez',      '+59899111005', 'eli@example.com',    NULL,      NULL, 'Lumbar', 'active', 7),
  ('c-fede',   'Federico Martínez','+59899111006', NULL,                  NULL,      NULL, NULL, 'paused', 7),
  ('c-gabi',   'Gabriela López',   '+59899111007', NULL,                  'gabi.l',  'Empezar a entrenar', NULL, 'lead', 7),
  ('c-hugo',   'Hugo Castro',      '+59899111008', 'hugo@example.com',   NULL,      NULL, NULL, 'active', 7);

-- Packs (dates relative to today)
INSERT INTO client_products (id, client_id, product_id, sessions_total, sessions_left, starts_at, expires_at, price_cents, paid_cents) VALUES
  ('cp-ana',   'c-ana',   'pr-8',   8, 6,    strftime('%Y-%m-%dT03:00:00.000Z','now','-10 days'), strftime('%Y-%m-%dT03:00:00.000Z','now','+20 days'), 280000, 280000),
  ('cp-bruno', 'c-bruno', 'pr-pt4', 4, 1,    strftime('%Y-%m-%dT03:00:00.000Z','now','-30 days'), strftime('%Y-%m-%dT03:00:00.000Z','now','+15 days'), 360000, 360000),
  ('cp-carla', 'c-carla', 'pr-mes', NULL, NULL, strftime('%Y-%m-%dT03:00:00.000Z','now','-26 days'), strftime('%Y-%m-%dT03:00:00.000Z','now','+4 days'), 390000, 331500),
  ('cp-diego', 'c-diego', 'pr-8',   8, 2,    strftime('%Y-%m-%dT03:00:00.000Z','now','-20 days'), strftime('%Y-%m-%dT03:00:00.000Z','now','+10 days'), 280000, 280000),
  ('cp-eli',   'c-eli',   'pr-8',   8, 8,    strftime('%Y-%m-%dT03:00:00.000Z','now','-1 days'),  strftime('%Y-%m-%dT03:00:00.000Z','now','+29 days'), 280000, 280000),
  ('cp-hugo',  'c-hugo',  'pr-pt4', 4, 4,    strftime('%Y-%m-%dT03:00:00.000Z','now','-2 days'),  strftime('%Y-%m-%dT03:00:00.000Z','now','+43 days'), 360000, 360000);
UPDATE client_products SET promotion_id = 'promo-verano' WHERE id = 'cp-carla';
UPDATE promotions SET uses = 1 WHERE id = 'promo-verano';

INSERT INTO credit_events (id, client_product_id, delta, reason) VALUES
  ('ce-1', 'cp-ana', 8, 'manual: seed'), ('ce-2', 'cp-ana', -2, 'attended'),
  ('ce-3', 'cp-bruno', 4, 'manual: seed'), ('ce-4', 'cp-bruno', -3, 'attended'),
  ('ce-5', 'cp-diego', 8, 'manual: seed'), ('ce-6', 'cp-diego', -6, 'attended'),
  ('ce-7', 'cp-eli', 8, 'manual: seed'), ('ce-8', 'cp-hugo', 4, 'manual: seed');

-- A past attended session for Diego (12 days ago) so he shows as "hasn't trained lately"
INSERT INTO sessions (id, session_type_id, starts_at, ends_at, capacity, location, status) VALUES
  ('s-past', 'st-func', strftime('%Y-%m-%dT10:00:00.000Z','now','-12 days'), strftime('%Y-%m-%dT11:00:00.000Z','now','-12 days'), 8, 'Parque Rodó', 'scheduled');
INSERT INTO bookings (id, session_id, client_id, status, client_product_id) VALUES
  ('b-past', 's-past', 'c-diego', 'attended', 'cp-diego');

-- A week of recurring slots (0 = Monday)
INSERT INTO recurring_rules (id, session_type_id, weekday, start_time, location, capacity, client_id, valid_from) VALUES
  ('r-mon-07', 'st-func', 0, '07:00', 'Parque Rodó', 8, NULL, date('now','-7 days')),
  ('r-mon-19', 'st-func', 0, '19:00', 'Rambla Pocitos', 8, NULL, date('now','-7 days')),
  ('r-tue-18', 'st-pt',   1, '18:00', 'Estudio', 1, 'c-bruno', date('now','-7 days')),
  ('r-wed-07', 'st-func', 2, '07:00', 'Parque Rodó', 8, NULL, date('now','-7 days')),
  ('r-thu-18', 'st-pt',   3, '18:00', 'Estudio', 1, 'c-hugo', date('now','-7 days')),
  ('r-fri-07', 'st-func', 4, '07:00', 'Parque Rodó', 8, NULL, date('now','-7 days')),
  ('r-sat-09', 'st-func', 5, '09:00', 'Playa Ramírez', 12, NULL, date('now','-7 days')),
  ('r-day-12', 'st-func', 0, '12:30', 'Parque Rodó', 6, NULL, date('now','-7 days')),
  ('r-tue-12', 'st-func', 1, '12:30', 'Parque Rodó', 6, NULL, date('now','-7 days')),
  ('r-wed-12', 'st-func', 2, '12:30', 'Parque Rodó', 6, NULL, date('now','-7 days')),
  ('r-thu-12', 'st-func', 3, '12:30', 'Parque Rodó', 6, NULL, date('now','-7 days')),
  ('r-fri-12', 'st-func', 4, '12:30', 'Parque Rodó', 6, NULL, date('now','-7 days')),
  ('r-sat-12', 'st-func', 5, '12:30', 'Parque Rodó', 6, NULL, date('now','-7 days')),
  ('r-sun-10', 'st-func', 6, '10:00', 'Playa Ramírez', 10, NULL, date('now','-7 days'));
