import type { Db } from './connection.js'
import type { Migration } from './migrations.js'

export const v26Migrations: Migration[] = [
  {
    version: 26,
    name: 'comment_images_json',
    sql: '',
    run(db: Db) {
      const cols = db.prepare('PRAGMA table_info(comments)').all() as Array<{ name: string }>
      const hasImages = cols.some((c) => c.name === 'images_json')
      if (!hasImages) {
        db.exec("ALTER TABLE comments ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]'")
      }
    }
  }
]
