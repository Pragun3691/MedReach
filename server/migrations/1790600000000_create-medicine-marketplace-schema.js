const timestamps = {
  created_at: {
    type: 'timestamptz',
    notNull: true,
    default: pgm => pgm.func('current_timestamp'),
  },
  updated_at: {
    type: 'timestamptz',
    notNull: true,
    default: pgm => pgm.func('current_timestamp'),
  },
}

const dosageForms = [
  'tablet',
  'capsule',
  'syrup',
  'suspension',
  'drops',
  'ointment',
  'cream',
  'gel',
  'inhaler',
  'injection',
  'powder',
  'solution',
  'other',
]

const medicineCategories = [
  'pain_fever',
  'antibiotic',
  'allergy',
  'digestive',
  'respiratory',
  'cardiac',
  'diabetes',
  'dermatology',
  'vitamins',
  'eye_ear',
  'other',
]

const sellingUnits = [
  'tablet',
  'capsule',
  'bottle',
  'tube',
  'vial',
  'sachet',
  'inhaler',
  'dropper',
  'ampoule',
  'unit',
]

const orderStatuses = [
  'placed',
  'confirmed',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
]

function sqlList(values) {
  return values.map(value => `'${value}'`).join(', ')
}

function finiteNonNegativeMoneyCheck(column) {
  return `${column} >= 0 AND ${column} <= 99999999.99 AND ${column} <> 'NaN'::numeric`
}

export function up(pgm) {
  const timestampColumns = Object.fromEntries(
    Object.entries(timestamps).map(([name, definition]) => [
      name,
      {
        ...definition,
        default: definition.default(pgm),
      },
    ]),
  )

  pgm.createTable('medicines', {
    id: 'bigserial',
    name: { type: 'varchar(200)', notNull: true },
    name_hi: { type: 'varchar(200)' },
    manufacturer: { type: 'varchar(160)', notNull: true },
    strength: { type: 'varchar(100)', notNull: true },
    dosage_form: { type: 'varchar(40)', notNull: true },
    category: { type: 'varchar(60)', notNull: true },
    description: { type: 'text' },
    description_hi: { type: 'text' },
    prescription_classification: { type: 'varchar(20)', notNull: true },
    selling_unit: { type: 'varchar(30)', notNull: true },
    price: { type: 'numeric(10,2)', notNull: true },
    stock_quantity: { type: 'integer', notNull: true, default: 0 },
    image_path: { type: 'varchar(255)' },
    is_active: { type: 'boolean', notNull: true, default: true },
    ...timestampColumns,
  }, {
    constraints: {
      primaryKey: 'id',
    },
  })

  pgm.addConstraint('medicines', 'medicines_name_nonblank', {
    check: "btrim(name) <> ''",
  })
  pgm.addConstraint('medicines', 'medicines_name_hi_valid', {
    check: "name_hi IS NULL OR btrim(name_hi) <> ''",
  })
  pgm.addConstraint('medicines', 'medicines_manufacturer_nonblank', {
    check: "btrim(manufacturer) <> ''",
  })
  pgm.addConstraint('medicines', 'medicines_strength_nonblank', {
    check: "btrim(strength) <> ''",
  })
  pgm.addConstraint('medicines', 'medicines_dosage_form_valid', {
    check: `dosage_form IN (${sqlList(dosageForms)})`,
  })
  pgm.addConstraint('medicines', 'medicines_category_valid', {
    check: `category IN (${sqlList(medicineCategories)})`,
  })
  pgm.addConstraint('medicines', 'medicines_description_valid', {
    check: "description IS NULL OR (btrim(description) <> '' AND char_length(description) <= 4000)",
  })
  pgm.addConstraint('medicines', 'medicines_description_hi_valid', {
    check: "description_hi IS NULL OR (btrim(description_hi) <> '' AND char_length(description_hi) <= 4000)",
  })
  pgm.addConstraint('medicines', 'medicines_prescription_classification_valid', {
    check: "prescription_classification IN ('otc', 'prescription_only')",
  })
  pgm.addConstraint('medicines', 'medicines_selling_unit_valid', {
    check: `selling_unit IN (${sqlList(sellingUnits)})`,
  })
  pgm.addConstraint('medicines', 'medicines_price_valid', {
    check: finiteNonNegativeMoneyCheck('price'),
  })
  pgm.addConstraint('medicines', 'medicines_stock_nonnegative', {
    check: 'stock_quantity >= 0',
  })
  pgm.addConstraint('medicines', 'medicines_image_path_internal', {
    check: "image_path IS NULL OR (image_path LIKE '/%' AND image_path NOT LIKE '//%' AND position(chr(92) in image_path) = 0 AND btrim(image_path) = image_path)",
  })

  pgm.sql(`
    CREATE UNIQUE INDEX "medicines_active_identity_unique"
    ON "medicines" (
      lower(btrim(name)),
      lower(btrim(manufacturer)),
      lower(btrim(strength)),
      dosage_form,
      selling_unit
    )
    WHERE is_active = TRUE
  `)
  pgm.createIndex('medicines', ['is_active', 'category', 'prescription_classification', 'name'], {
    name: 'medicines_active_browse_idx',
  })

  pgm.addColumns('consultation_prescription_items', {
    medicine_id: {
      type: 'bigint',
      references: 'medicines',
      onDelete: 'RESTRICT',
    },
    authorized_quantity: {
      type: 'integer',
    },
  })
  pgm.addConstraint(
    'consultation_prescription_items',
    'consultation_prescription_items_catalog_auth_valid',
    {
      check: `
        (medicine_id IS NULL AND authorized_quantity IS NULL)
        OR
        (medicine_id IS NOT NULL AND authorized_quantity IS NOT NULL AND authorized_quantity > 0)
      `,
    },
  )
  pgm.createIndex('consultation_prescription_items', 'medicine_id', {
    name: 'consultation_prescription_items_medicine_idx',
    where: 'medicine_id IS NOT NULL',
  })

  pgm.createTable('medicine_orders', {
    id: 'bigserial',
    patient_id: {
      type: 'bigint',
      notNull: true,
      references: 'patient_profiles(user_id)',
      onDelete: 'RESTRICT',
    },
    idempotency_key: { type: 'varchar(100)', notNull: true },
    checkout_payload_hash: { type: 'char(64)', notNull: true },
    status: { type: 'varchar(20)', notNull: true, default: 'placed' },
    total_amount: { type: 'numeric(10,2)', notNull: true },
    confirmed_at: { type: 'timestamptz' },
    processing_at: { type: 'timestamptz' },
    shipped_at: { type: 'timestamptz' },
    delivered_at: { type: 'timestamptz' },
    cancelled_by_user_id: {
      type: 'bigint',
      references: 'users',
      onDelete: 'RESTRICT',
    },
    cancellation_reason: { type: 'text' },
    cancelled_at: { type: 'timestamptz' },
    ...timestampColumns,
  }, {
    constraints: {
      primaryKey: 'id',
    },
  })

  pgm.addConstraint('medicine_orders', 'medicine_orders_idempotency_key_valid', {
    check: "btrim(idempotency_key) <> '' AND char_length(idempotency_key) >= 16",
  })
  pgm.addConstraint('medicine_orders', 'medicine_orders_payload_hash_valid', {
    check: "checkout_payload_hash ~ '^[a-f0-9]{64}$'",
  })
  pgm.addConstraint('medicine_orders', 'medicine_orders_status_valid', {
    check: `status IN (${sqlList(orderStatuses)})`,
  })
  pgm.addConstraint('medicine_orders', 'medicine_orders_total_amount_valid', {
    check: finiteNonNegativeMoneyCheck('total_amount'),
  })
  pgm.addConstraint('medicine_orders', 'medicine_orders_cancellation_reason_valid', {
    check: "cancellation_reason IS NULL OR (btrim(cancellation_reason) <> '' AND char_length(cancellation_reason) <= 1000)",
  })
  pgm.addConstraint('medicine_orders', 'medicine_orders_cancellation_metadata_valid', {
    check: `
      (status = 'cancelled' AND cancelled_by_user_id IS NOT NULL AND cancelled_at IS NOT NULL)
      OR
      (status <> 'cancelled' AND cancelled_by_user_id IS NULL AND cancellation_reason IS NULL AND cancelled_at IS NULL)
    `,
  })
  pgm.addConstraint('medicine_orders', 'medicine_orders_patient_idempotency_unique', {
    unique: ['patient_id', 'idempotency_key'],
  })

  pgm.createIndex('medicine_orders', ['patient_id', { name: 'created_at', sort: 'DESC' }, { name: 'id', sort: 'DESC' }], {
    name: 'medicine_orders_patient_created_idx',
  })
  pgm.createIndex('medicine_orders', ['status', 'created_at', 'id'], {
    name: 'medicine_orders_status_created_idx',
  })

  pgm.createTable('medicine_order_items', {
    id: 'bigserial',
    order_id: {
      type: 'bigint',
      notNull: true,
      references: 'medicine_orders',
      onDelete: 'RESTRICT',
    },
    medicine_id: {
      type: 'bigint',
      notNull: true,
      references: 'medicines',
      onDelete: 'RESTRICT',
    },
    quantity: { type: 'integer', notNull: true },
    medicine_name_snapshot: { type: 'varchar(200)', notNull: true },
    medicine_name_hi_snapshot: { type: 'varchar(200)' },
    manufacturer_snapshot: { type: 'varchar(160)', notNull: true },
    strength_snapshot: { type: 'varchar(100)', notNull: true },
    dosage_form_snapshot: { type: 'varchar(40)', notNull: true },
    selling_unit_snapshot: { type: 'varchar(30)', notNull: true },
    unit_price_snapshot: { type: 'numeric(10,2)', notNull: true },
    line_total: { type: 'numeric(10,2)', notNull: true },
    prescription_classification_snapshot: { type: 'varchar(20)', notNull: true },
    created_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
  }, {
    constraints: {
      primaryKey: 'id',
    },
  })

  pgm.addConstraint('medicine_order_items', 'medicine_order_items_quantity_positive', {
    check: 'quantity > 0',
  })
  pgm.addConstraint('medicine_order_items', 'medicine_order_items_name_nonblank', {
    check: "btrim(medicine_name_snapshot) <> ''",
  })
  pgm.addConstraint('medicine_order_items', 'medicine_order_items_name_hi_valid', {
    check: "medicine_name_hi_snapshot IS NULL OR btrim(medicine_name_hi_snapshot) <> ''",
  })
  pgm.addConstraint('medicine_order_items', 'medicine_order_items_manufacturer_nonblank', {
    check: "btrim(manufacturer_snapshot) <> ''",
  })
  pgm.addConstraint('medicine_order_items', 'medicine_order_items_strength_nonblank', {
    check: "btrim(strength_snapshot) <> ''",
  })
  pgm.addConstraint('medicine_order_items', 'medicine_order_items_dosage_form_valid', {
    check: `dosage_form_snapshot IN (${sqlList(dosageForms)})`,
  })
  pgm.addConstraint('medicine_order_items', 'medicine_order_items_selling_unit_valid', {
    check: `selling_unit_snapshot IN (${sqlList(sellingUnits)})`,
  })
  pgm.addConstraint('medicine_order_items', 'medicine_order_items_unit_price_valid', {
    check: finiteNonNegativeMoneyCheck('unit_price_snapshot'),
  })
  pgm.addConstraint('medicine_order_items', 'medicine_order_items_line_total_valid', {
    check: `${finiteNonNegativeMoneyCheck('line_total')} AND line_total = round(unit_price_snapshot * quantity, 2)`,
  })
  pgm.addConstraint('medicine_order_items', 'medicine_order_items_classification_valid', {
    check: "prescription_classification_snapshot IN ('otc', 'prescription_only')",
  })
  pgm.addConstraint('medicine_order_items', 'medicine_order_items_order_medicine_unique', {
    unique: ['order_id', 'medicine_id'],
  })

  pgm.createIndex('medicine_order_items', 'medicine_id', {
    name: 'medicine_order_items_medicine_idx',
  })

  pgm.createTable('medicine_prescription_allocations', {
    id: 'bigserial',
    order_item_id: {
      type: 'bigint',
      notNull: true,
      references: 'medicine_order_items',
      onDelete: 'RESTRICT',
    },
    prescription_item_id: {
      type: 'bigint',
      notNull: true,
      references: 'consultation_prescription_items',
      onDelete: 'RESTRICT',
    },
    allocated_quantity: { type: 'integer', notNull: true },
    released_at: { type: 'timestamptz' },
    created_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
  }, {
    constraints: {
      primaryKey: 'id',
    },
  })

  pgm.addConstraint('medicine_prescription_allocations', 'medicine_prescription_allocations_qty_positive', {
    check: 'allocated_quantity > 0',
  })
  pgm.addConstraint('medicine_prescription_allocations', 'medicine_prescription_allocations_pair_unique', {
    unique: ['order_item_id', 'prescription_item_id'],
  })

  pgm.createIndex('medicine_prescription_allocations', 'prescription_item_id', {
    name: 'medicine_prescription_allocations_active_rx_idx',
    where: 'released_at IS NULL',
  })
  pgm.createIndex('medicine_prescription_allocations', 'order_item_id', {
    name: 'medicine_prescription_allocations_order_item_idx',
  })
}

export function down(pgm) {
  pgm.dropTable('medicine_prescription_allocations')
  pgm.dropTable('medicine_order_items')
  pgm.dropTable('medicine_orders')
  pgm.dropIndex('consultation_prescription_items', 'medicine_id', {
    name: 'consultation_prescription_items_medicine_idx',
  })
  pgm.dropConstraint('consultation_prescription_items', 'consultation_prescription_items_catalog_auth_valid')
  pgm.dropColumns('consultation_prescription_items', ['medicine_id', 'authorized_quantity'])
  pgm.dropTable('medicines')
}
