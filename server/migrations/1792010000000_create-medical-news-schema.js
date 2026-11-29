import { escapeValue } from 'node-pg-migrate'

export const medicalNewsSourcesSeed = [
  [
    'cdc-online-newsroom',
    'CDC Online Newsroom',
    'Source: CDC',
    'https://tools.cdc.gov/api/v2/resources/media/132608.rss',
    'https://www.cdc.gov/media/',
    'public-health',
    'en',
  ],
  [
    'cdc-food-safety-outbreaks',
    'CDC Food Safety & Outbreaks',
    'Source: CDC',
    'https://tools.cdc.gov/api/v2/resources/media/379374.rss',
    'https://www.cdc.gov/foodsafety/outbreaks/',
    'outbreaks-safety',
    'en',
  ],
]

function buildTimestamps(pgm) {
  return {
    created_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
    updated_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
  }
}

export function up(pgm) {
  const timestampColumns = buildTimestamps(pgm)

  pgm.createTable('medical_news_sources', {
    id: 'bigserial',
    source_key: { type: 'varchar(60)', notNull: true, unique: true },
    name: { type: 'varchar(120)', notNull: true },
    attribution_label: { type: 'varchar(120)', notNull: true },
    feed_url: { type: 'varchar(500)', notNull: true },
    homepage_url: { type: 'varchar(500)', notNull: true },
    default_category: { type: 'varchar(60)', notNull: true },
    language: { type: 'varchar(5)', notNull: true, default: 'en' },
    is_active: { type: 'boolean', notNull: true, default: true },
    etag: { type: 'varchar(300)' },
    last_modified_header: { type: 'varchar(120)' },
    last_fetched_at: { type: 'timestamptz' },
    last_success_at: { type: 'timestamptz' },
    consecutive_failures: { type: 'integer', notNull: true, default: 0 },
    last_error_code: { type: 'varchar(80)' },
    created_at: timestampColumns.created_at,
    updated_at: timestampColumns.updated_at,
  }, {
    constraints: {
      primaryKey: 'id',
    },
  })

  pgm.addConstraint('medical_news_sources', 'medical_news_sources_key_valid', {
    check: "source_key ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'",
  })
  pgm.addConstraint('medical_news_sources', 'medical_news_sources_name_nonblank', {
    check: "name ~ '[^[:space:]]'",
  })
  pgm.addConstraint('medical_news_sources', 'medical_news_sources_attribution_nonblank', {
    check: "attribution_label ~ '[^[:space:]]'",
  })
  pgm.addConstraint('medical_news_sources', 'medical_news_sources_feed_url_https', {
    check: "feed_url ~ '^https://[^[:space:]]+$'",
  })
  pgm.addConstraint('medical_news_sources', 'medical_news_sources_homepage_url_https', {
    check: "homepage_url ~ '^https://[^[:space:]]+$'",
  })
  pgm.addConstraint('medical_news_sources', 'medical_news_sources_default_category_valid', {
    check: "default_category ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'",
  })
  pgm.addConstraint('medical_news_sources', 'medical_news_sources_language_valid', {
    check: "language IN ('en', 'hi')",
  })
  pgm.addConstraint('medical_news_sources', 'medical_news_sources_consecutive_failures_nonnegative', {
    check: 'consecutive_failures >= 0',
  })
  pgm.addConstraint('medical_news_sources', 'medical_news_sources_etag_nonblank', {
    check: "etag IS NULL OR etag ~ '[^[:space:]]'",
  })
  pgm.addConstraint('medical_news_sources', 'medical_news_sources_last_modified_nonblank', {
    check: "last_modified_header IS NULL OR last_modified_header ~ '[^[:space:]]'",
  })
  pgm.addConstraint('medical_news_sources', 'medical_news_sources_last_error_code_nonblank', {
    check: "last_error_code IS NULL OR last_error_code ~ '[^[:space:]]'",
  })

  const sourceValuesSql = medicalNewsSourcesSeed
    .map(([sourceKey, name, attributionLabel, feedUrl, homepageUrl, defaultCategory, language]) => (
      `(${escapeValue(sourceKey)}, ${escapeValue(name)}, ${escapeValue(attributionLabel)}, ${escapeValue(feedUrl)}, ${escapeValue(homepageUrl)}, ${escapeValue(defaultCategory)}, ${escapeValue(language)})`
    ))
    .join(',\n      ')

  pgm.sql(`
    INSERT INTO medical_news_sources (
      source_key, name, attribution_label, feed_url, homepage_url, default_category, language
    )
    VALUES
      ${sourceValuesSql}
  `)

  pgm.createTable('medical_news_items', {
    id: 'bigserial',
    source_id: {
      type: 'bigint',
      notNull: true,
      references: 'medical_news_sources(id)',
      onDelete: 'RESTRICT',
    },
    external_guid: { type: 'varchar(500)', notNull: true },
    canonical_url: { type: 'varchar(1000)', notNull: true, unique: true },
    title: { type: 'varchar(300)', notNull: true },
    summary: { type: 'varchar(1000)', notNull: true, default: '' },
    category: { type: 'varchar(60)', notNull: true },
    language: { type: 'varchar(5)', notNull: true, default: 'en' },
    published_at: { type: 'timestamptz', notNull: true },
    fetched_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
    created_at: timestampColumns.created_at,
    updated_at: timestampColumns.updated_at,
  }, {
    constraints: {
      primaryKey: 'id',
    },
  })

  pgm.addConstraint('medical_news_items', 'medical_news_items_source_guid_unique', {
    unique: ['source_id', 'external_guid'],
  })
  pgm.addConstraint('medical_news_items', 'medical_news_items_external_guid_nonblank', {
    check: "external_guid ~ '[^[:space:]]'",
  })
  pgm.addConstraint('medical_news_items', 'medical_news_items_canonical_url_https', {
    check: "canonical_url ~ '^https://[^[:space:]]+$'",
  })
  pgm.addConstraint('medical_news_items', 'medical_news_items_title_nonblank', {
    check: "title ~ '[^[:space:]]'",
  })
  pgm.addConstraint('medical_news_items', 'medical_news_items_category_valid', {
    check: "category ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'",
  })
  pgm.addConstraint('medical_news_items', 'medical_news_items_language_valid', {
    check: "language IN ('en', 'hi')",
  })

  pgm.createIndex('medical_news_items', [{ name: 'published_at', sort: 'DESC' }, { name: 'id', sort: 'DESC' }], {
    name: 'medical_news_items_published_idx',
  })
  pgm.createIndex('medical_news_items', ['source_id', { name: 'published_at', sort: 'DESC' }, { name: 'id', sort: 'DESC' }], {
    name: 'medical_news_items_source_published_idx',
  })
  pgm.createIndex('medical_news_items', ['category', { name: 'published_at', sort: 'DESC' }, { name: 'id', sort: 'DESC' }], {
    name: 'medical_news_items_category_published_idx',
  })
}

export function down(pgm) {
  pgm.dropTable('medical_news_items')
  pgm.dropTable('medical_news_sources')
}
