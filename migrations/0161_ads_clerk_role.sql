-- Role 7: ads clerk. Can only use /admin/follow-ups/add (enforced in code, not via role_permissions).
INSERT OR IGNORE INTO roles (id, role_name, role_name_ar, description, is_system_role)
VALUES (7, 'ads_clerk', 'موظف إعلانات', 'إضافة متابعات يدوية من نموذج الإضافة فقط بدون أي صلاحيات أخرى', 1);
