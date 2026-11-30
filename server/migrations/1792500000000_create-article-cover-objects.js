export function up(pgm) {
  pgm.createTable('article_cover_objects', {
    key: { type: 'varchar(500)', primaryKey: true },
    content_type: { type: 'varchar(50)', notNull: true },
    size_bytes: { type: 'integer', notNull: true },
    data: { type: 'bytea', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  })
  pgm.addConstraint('article_cover_objects', 'article_cover_objects_payload_valid', {
    check: "size_bytes BETWEEN 1 AND 2097152 AND octet_length(data)=size_bytes AND content_type IN ('image/jpeg','image/png','image/webp')",
  })
}

export function down() {
  throw new Error('Article cover storage is forward-only: preserve current and historical cover bytes.')
}
