import { escapeValue } from 'node-pg-migrate'

export const articleCategoriesSeed = [
  ['general-health', 'General Health', 'सामान्य स्वास्थ्य', 1],
  ['nutrition-fitness', 'Nutrition & Fitness', 'पोषण और फिटनेस', 2],
  ['diabetes', 'Diabetes', 'मधुमेह', 3],
  ['heart-health', 'Heart Health', 'हृदय स्वास्थ्य', 4],
  ['mental-health', 'Mental Health', 'मानसिक स्वास्थ्य', 5],
  ['womens-health', "Women's Health", 'महिला स्वास्थ्य', 6],
  ['child-health', 'Child Health', 'बाल स्वास्थ्य', 7],
  ['skin-hair', 'Skin & Hair', 'त्वचा और बाल', 8],
  ['preventive-care', 'Preventive Care', 'रोकथाम देखभाल', 9],
  ['other', 'Other', 'अन्य', 10],
]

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

function buildTimestamps(pgm) {
  return Object.fromEntries(
    Object.entries(timestamps).map(([name, definition]) => [
      name,
      {
        ...definition,
        default: definition.default(pgm),
      },
    ]),
  )
}

export function up(pgm) {
  const timestampColumns = buildTimestamps(pgm)

  pgm.createTable('article_categories', {
    id: 'bigserial',
    slug: { type: 'varchar(60)', notNull: true, unique: true },
    name_en: { type: 'varchar(80)', notNull: true },
    name_hi: { type: 'varchar(120)', notNull: true },
    display_order: { type: 'integer', notNull: true, default: 0 },
    created_at: timestampColumns.created_at,
  }, {
    constraints: {
      primaryKey: 'id',
    },
  })

  pgm.addConstraint('article_categories', 'article_categories_slug_valid', {
    check: "slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'",
  })
  pgm.addConstraint('article_categories', 'article_categories_name_en_nonblank', {
    check: "name_en ~ '[^[:space:]]'",
  })
  pgm.addConstraint('article_categories', 'article_categories_name_hi_nonblank', {
    check: "name_hi ~ '[^[:space:]]'",
  })
  pgm.addConstraint('article_categories', 'article_categories_display_order_nonnegative', {
    check: 'display_order >= 0',
  })

  const categoryValuesSql = articleCategoriesSeed
    .map(([slug, nameEn, nameHi, order]) => (
      `(${escapeValue(slug)}, ${escapeValue(nameEn)}, ${escapeValue(nameHi)}, ${order})`
    ))
    .join(',\n      ')

  pgm.sql(`
    INSERT INTO article_categories (slug, name_en, name_hi, display_order)
    VALUES
      ${categoryValuesSql}
  `)

  pgm.createTable('health_articles', {
    id: 'bigserial',
    author_doctor_id: {
      type: 'bigint',
      notNull: true,
      references: 'doctor_profiles(user_id)',
      onDelete: 'RESTRICT',
    },
    category_id: {
      type: 'bigint',
      references: 'article_categories(id)',
      onDelete: 'RESTRICT',
    },
    language: { type: 'varchar(5)', notNull: true, default: 'en' },
    title: { type: 'varchar(180)', notNull: true, default: '' },
    summary: { type: 'varchar(400)', notNull: true, default: '' },
    body_markdown: { type: 'text', notNull: true, default: '' },
    cover_image_key: { type: 'varchar(500)' },
    cover_image_mime: { type: 'varchar(50)' },
    cover_image_size_bytes: { type: 'integer' },
    cover_image_alt: { type: 'varchar(200)' },
    status: { type: 'varchar(20)', notNull: true, default: 'draft' },
    version: { type: 'integer', notNull: true, default: 1 },
    published_revision_number: { type: 'integer' },
    rejection_reason: { type: 'text' },
    archive_reason: { type: 'text' },
    submitted_at: { type: 'timestamptz' },
    reviewed_by_user_id: {
      type: 'bigint',
      references: 'users(id)',
      onDelete: 'RESTRICT',
    },
    reviewed_at: { type: 'timestamptz' },
    published_at: { type: 'timestamptz' },
    last_edited_after_publish_at: { type: 'timestamptz' },
    archived_by_user_id: {
      type: 'bigint',
      references: 'users(id)',
      onDelete: 'RESTRICT',
    },
    archived_at: { type: 'timestamptz' },
    ...timestampColumns,
  }, {
    constraints: {
      primaryKey: 'id',
    },
  })

  pgm.addConstraint('health_articles', 'health_articles_language_valid', {
    check: "language IN ('en', 'hi')",
  })
  pgm.addConstraint('health_articles', 'health_articles_status_valid', {
    check: "status IN ('draft', 'pending_review', 'rejected', 'published', 'archived')",
  })
  pgm.addConstraint('health_articles', 'health_articles_version_positive', {
    check: 'version > 0',
  })
  pgm.addConstraint('health_articles', 'health_articles_published_revision_positive', {
    check: 'published_revision_number IS NULL OR published_revision_number > 0',
  })
  pgm.addConstraint('health_articles', 'health_articles_body_length_valid', {
    check: 'char_length(body_markdown) <= 50000',
  })
  pgm.addConstraint('health_articles', 'health_articles_complete_content_for_review_or_publish', {
    check: `
      status IN ('draft', 'rejected', 'archived')
      OR (
        category_id IS NOT NULL
        AND char_length(regexp_replace(title, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 5
        AND char_length(regexp_replace(body_markdown, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 50
      )
    `,
  })
  pgm.addConstraint('health_articles', 'health_articles_cover_image_key_non_url', {
    check: "cover_image_key IS NULL OR (cover_image_key ~ '[^[:space:]]' AND cover_image_key !~ '[[:space:]]' AND cover_image_key !~* '^https?://')",
  })
  pgm.addConstraint('health_articles', 'health_articles_cover_image_mime_valid', {
    check: "cover_image_mime IS NULL OR cover_image_mime IN ('image/jpeg', 'image/png', 'image/webp')",
  })
  pgm.addConstraint('health_articles', 'health_articles_cover_image_size_valid', {
    check: 'cover_image_size_bytes IS NULL OR (cover_image_size_bytes > 0 AND cover_image_size_bytes <= 5242880)',
  })
  pgm.addConstraint('health_articles', 'health_articles_cover_image_alt_nonblank', {
    check: "cover_image_alt IS NULL OR cover_image_alt ~ '[^[:space:]]'",
  })
  pgm.addConstraint('health_articles', 'health_articles_cover_image_metadata_consistent', {
    check: `
      (
        cover_image_key IS NULL
        AND cover_image_mime IS NULL
        AND cover_image_size_bytes IS NULL
        AND cover_image_alt IS NULL
      )
      OR (
        cover_image_key IS NOT NULL
        AND cover_image_mime IS NOT NULL
        AND cover_image_size_bytes IS NOT NULL
      )
    `,
  })
  pgm.addConstraint('health_articles', 'health_articles_rejection_reason_valid', {
    check: `
      (status = 'rejected' AND rejection_reason IS NOT NULL AND rejection_reason ~ '[^[:space:]]' AND char_length(rejection_reason) <= 2000)
      OR (status <> 'rejected' AND rejection_reason IS NULL)
    `,
  })
  pgm.addConstraint('health_articles', 'health_articles_archive_metadata_valid', {
    check: `
      (status = 'archived' AND archived_at IS NOT NULL AND archived_by_user_id IS NOT NULL AND (archive_reason IS NULL OR (archive_reason ~ '[^[:space:]]' AND char_length(archive_reason) <= 2000)))
      OR (status <> 'archived' AND archived_at IS NULL AND archived_by_user_id IS NULL AND archive_reason IS NULL)
    `,
  })
  pgm.addConstraint('health_articles', 'health_articles_published_metadata_valid', {
    check: "status <> 'published' OR (published_at IS NOT NULL AND published_revision_number IS NOT NULL)",
  })

  pgm.createIndex('health_articles', [{ name: 'published_at', sort: 'DESC' }, { name: 'id', sort: 'DESC' }], {
    name: 'health_articles_public_published_idx',
    where: "status = 'published'",
  })
  pgm.createIndex('health_articles', ['category_id', { name: 'published_at', sort: 'DESC' }, { name: 'id', sort: 'DESC' }], {
    name: 'health_articles_category_published_idx',
    where: "status = 'published'",
  })
  pgm.createIndex('health_articles', ['author_doctor_id', 'status', { name: 'updated_at', sort: 'DESC' }], {
    name: 'health_articles_author_status_idx',
  })
  pgm.createIndex('health_articles', ['status', 'submitted_at', 'id'], {
    name: 'health_articles_moderation_queue_idx',
  })

  pgm.createTable('article_revisions', {
    id: 'bigserial',
    article_id: {
      type: 'bigint',
      notNull: true,
      references: 'health_articles(id)',
      onDelete: 'RESTRICT',
    },
    revision_number: { type: 'integer', notNull: true },
    article_version: { type: 'integer', notNull: true },
    category_id: {
      type: 'bigint',
      notNull: true,
      references: 'article_categories(id)',
      onDelete: 'RESTRICT',
    },
    language: { type: 'varchar(5)', notNull: true },
    title: { type: 'varchar(180)', notNull: true },
    summary: { type: 'varchar(400)', notNull: true, default: '' },
    body_markdown: { type: 'text', notNull: true },
    cover_image_key: { type: 'varchar(500)' },
    cover_image_mime: { type: 'varchar(50)' },
    cover_image_size_bytes: { type: 'integer' },
    cover_image_alt: { type: 'varchar(200)' },
    change_type: { type: 'varchar(30)', notNull: true },
    created_by_user_id: {
      type: 'bigint',
      notNull: true,
      references: 'users(id)',
      onDelete: 'RESTRICT',
    },
    created_at: timestampColumns.created_at,
  }, {
    constraints: {
      primaryKey: 'id',
    },
  })

  pgm.addConstraint('article_revisions', 'article_revisions_article_revision_unique', {
    unique: ['article_id', 'revision_number'],
  })
  pgm.addConstraint('article_revisions', 'article_revisions_article_id_id_unique', {
    unique: ['article_id', 'id'],
  })
  pgm.addConstraint('article_revisions', 'article_revisions_revision_positive', {
    check: 'revision_number > 0',
  })
  pgm.addConstraint('article_revisions', 'article_revisions_article_version_positive', {
    check: 'article_version > 0',
  })
  pgm.addConstraint('article_revisions', 'article_revisions_language_valid', {
    check: "language IN ('en', 'hi')",
  })
  pgm.addConstraint('article_revisions', 'article_revisions_content_complete', {
    check: "char_length(regexp_replace(title, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 5 AND char_length(regexp_replace(body_markdown, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 50 AND char_length(body_markdown) <= 50000",
  })
  pgm.addConstraint('article_revisions', 'article_revisions_change_type_valid', {
    check: "change_type IN ('submitted', 'published_initial', 'published_edit', 'archived_snapshot')",
  })
  pgm.addConstraint('article_revisions', 'article_revisions_cover_image_key_non_url', {
    check: "cover_image_key IS NULL OR (cover_image_key ~ '[^[:space:]]' AND cover_image_key !~ '[[:space:]]' AND cover_image_key !~* '^https?://')",
  })
  pgm.addConstraint('article_revisions', 'article_revisions_cover_image_mime_valid', {
    check: "cover_image_mime IS NULL OR cover_image_mime IN ('image/jpeg', 'image/png', 'image/webp')",
  })
  pgm.addConstraint('article_revisions', 'article_revisions_cover_image_size_valid', {
    check: 'cover_image_size_bytes IS NULL OR (cover_image_size_bytes > 0 AND cover_image_size_bytes <= 5242880)',
  })
  pgm.addConstraint('article_revisions', 'article_revisions_cover_image_alt_nonblank', {
    check: "cover_image_alt IS NULL OR cover_image_alt ~ '[^[:space:]]'",
  })
  pgm.addConstraint('article_revisions', 'article_revisions_cover_image_metadata_consistent', {
    check: `
      (
        cover_image_key IS NULL
        AND cover_image_mime IS NULL
        AND cover_image_size_bytes IS NULL
        AND cover_image_alt IS NULL
      )
      OR (
        cover_image_key IS NOT NULL
        AND cover_image_mime IS NOT NULL
        AND cover_image_size_bytes IS NOT NULL
      )
    `,
  })

  pgm.createIndex('article_revisions', ['article_id', { name: 'revision_number', sort: 'DESC' }], {
    name: 'article_revisions_article_revision_desc_idx',
  })

  // Composite FK guarantees any published_revision_number belongs to the same article.
  // MATCH SIMPLE skips the check while published_revision_number is NULL (draft/pending/rejected).
  pgm.sql(`
    ALTER TABLE health_articles
      ADD CONSTRAINT health_articles_published_revision_same_article_fk
      FOREIGN KEY (id, published_revision_number)
      REFERENCES article_revisions(article_id, revision_number)
      ON DELETE RESTRICT
  `)

  pgm.createTable('article_moderation_events', {
    id: 'bigserial',
    article_id: {
      type: 'bigint',
      notNull: true,
      references: 'health_articles(id)',
      onDelete: 'RESTRICT',
    },
    revision_id: { type: 'bigint', notNull: true },
    article_version: { type: 'integer', notNull: true },
    action: { type: 'varchar(30)', notNull: true },
    from_status: { type: 'varchar(20)', notNull: true },
    to_status: { type: 'varchar(20)', notNull: true },
    reason: { type: 'text' },
    actor_user_id: {
      type: 'bigint',
      notNull: true,
      references: 'users(id)',
      onDelete: 'RESTRICT',
    },
    created_at: timestampColumns.created_at,
  }, {
    constraints: {
      primaryKey: 'id',
    },
  })

  pgm.sql(`
    ALTER TABLE article_moderation_events
      ADD CONSTRAINT article_moderation_events_same_article_revision_fk
      FOREIGN KEY (article_id, revision_id)
      REFERENCES article_revisions(article_id, id)
      ON DELETE RESTRICT
  `)

  pgm.addConstraint('article_moderation_events', 'article_moderation_events_version_positive', {
    check: 'article_version > 0',
  })
  pgm.addConstraint('article_moderation_events', 'article_moderation_events_action_valid', {
    check: "action IN ('submitted', 'withdrawn', 'approved', 'rejected', 'archived', 'published_edit')",
  })
  pgm.addConstraint('article_moderation_events', 'article_moderation_events_from_status_valid', {
    check: "from_status IN ('draft', 'pending_review', 'rejected', 'published', 'archived')",
  })
  pgm.addConstraint('article_moderation_events', 'article_moderation_events_to_status_valid', {
    check: "to_status IN ('draft', 'pending_review', 'rejected', 'published', 'archived')",
  })
  pgm.addConstraint('article_moderation_events', 'article_moderation_events_transition_valid', {
    check: `
      (action = 'submitted' AND from_status IN ('draft', 'rejected') AND to_status = 'pending_review')
      OR (action = 'withdrawn' AND ((from_status = 'pending_review' AND to_status = 'draft') OR (from_status = 'published' AND to_status = 'archived')))
      OR (action = 'approved' AND from_status = 'pending_review' AND to_status = 'published')
      OR (action = 'rejected' AND from_status = 'pending_review' AND to_status = 'rejected')
      OR (action = 'archived' AND from_status = 'published' AND to_status = 'archived')
      OR (action = 'published_edit' AND from_status = 'published' AND to_status = 'published')
    `,
  })
  pgm.addConstraint('article_moderation_events', 'article_moderation_events_rejected_reason_required', {
    check: `
      (action = 'rejected' AND reason IS NOT NULL AND reason ~ '[^[:space:]]' AND char_length(reason) <= 2000)
      OR action <> 'rejected'
    `,
  })
  pgm.addConstraint('article_moderation_events', 'article_moderation_events_archived_reason_required', {
    check: `
      (action = 'archived' AND reason IS NOT NULL AND reason ~ '[^[:space:]]' AND char_length(reason) <= 2000)
      OR action <> 'archived'
    `,
  })
  pgm.addConstraint('article_moderation_events', 'article_moderation_events_reason_nonblank', {
    check: "reason IS NULL OR reason ~ '[^[:space:]]'",
  })

  pgm.createIndex('article_moderation_events', ['article_id', { name: 'created_at', sort: 'DESC' }, { name: 'id', sort: 'DESC' }], {
    name: 'article_moderation_events_article_created_idx',
  })
  pgm.createIndex('article_moderation_events', ['action', { name: 'created_at', sort: 'DESC' }], {
    name: 'article_moderation_events_action_created_idx',
  })
}

export function down() {
  throw new Error('Health articles migration is forward-only: preserve published content, revision history and moderation audit logs; use a corrective forward migration.')
}
