import { pgEnum } from "drizzle-orm/pg-core";
import { LEGACY_ENUMS } from "@orchesh/shared";

// shortcut: pg enums for columns FX1.1 drops (AUDIT.md X3) — upgrade: delete with those columns in FX1.1
export const autonomyEnum = pgEnum("autonomy", LEGACY_ENUMS.autonomy);
export const taskStatusEnum = pgEnum("task_status", LEGACY_ENUMS.taskStatus);
export const retentionClassEnum = pgEnum("retention_class", LEGACY_ENUMS.retentionClass);
export const valueSourceEnum = pgEnum("value_source", LEGACY_ENUMS.valueSource);
export const tierEnum = pgEnum("tier", LEGACY_ENUMS.tier);
export const extensionSessionStatusEnum = pgEnum("extension_session_status", LEGACY_ENUMS.extensionSessionStatus);
