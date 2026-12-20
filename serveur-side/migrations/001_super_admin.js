import bcrypt from "bcryptjs";

export const name = "001_super_admin";

export const up = async (client) => {
  // Upgrade existing databases whose role column only accepts user/admin.
  await client.query(`ALTER TABLE users ALTER COLUMN role TYPE VARCHAR(20)`);
  await client.query(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`);
  await client.query(`
    ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('user', 'admin', 'super_admin'))
  `);

  const passwordHash = await bcrypt.hash("123456", 10);
  await client.query(
    `INSERT INTO users (name, email, password, role)
     VALUES ($1, $2, $3, 'super_admin')
     ON CONFLICT (email)
     DO UPDATE SET password = EXCLUDED.password, role = 'super_admin'`,
    ["Super Admin", "ouaadzouhair11@gmail.com", passwordHash]
  );
};
