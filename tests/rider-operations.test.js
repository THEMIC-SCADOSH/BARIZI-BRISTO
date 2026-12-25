const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("rider operations migration uses role-gated RPCs and RLS", () => {
  const migration = fs.readFileSync(
    path.join(__dirname, "..", "supabase", "migrations", "20261225151500_rider_operations.sql"),
    "utf8"
  );
  assert.match(migration, /CREATE POLICY "Riders read own Barizi location"/);
  assert.match(migration, /CREATE POLICY "Admins read all Barizi rider locations"/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.rider_share_location/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.admin_set_rider_compensation/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.admin_record_rider_conduct/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.admin_record_rider_incentive/);
  assert.match(migration, /SECURITY DEFINER/);
  assert.match(migration, /raw_app_meta_data ->> 'barizi_role' = 'rider'/);
  assert.match(migration, /CREATE TRIGGER record_barizi_rider_delivery_earning/);
});

test("rider and admin dashboards expose location, conduct and compensation controls", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "barizi.js"), "utf8");
  assert.match(source, /Start location sharing/);
  assert.match(source, /rider_share_location/);
  assert.match(source, /Assign or reassign an order/);
  assert.match(source, /Compensation settings/);
  assert.match(source, /Record warning \/ route issue/);
  assert.match(source, /admin_set_rider_compensation/);
  assert.match(source, /admin_record_rider_incentive/);
  assert.match(source, /admin_record_rider_conduct/);
});
