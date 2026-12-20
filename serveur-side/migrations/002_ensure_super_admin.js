import bcrypt from "bcryptjs";

export const name = "002_ensure_super_admin";

export const up = async (client) => {
  const passwordHash = await bcrypt.hash("12345", 10);
  await client.query(
    `INSERT INTO users (name, email, password, role)
     VALUES ($1, $2, $3, 'super_admin')
     ON CONFLICT (email)
     DO UPDATE SET role = 'super_admin'`,
    ["Super Admin", "ouaadzouhair11@gmail.com", passwordHash]
  );
};
