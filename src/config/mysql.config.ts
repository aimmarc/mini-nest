import { registerAs } from "../libs/nest";

export default registerAs("mysql", () => ({
  host: process.env.MYSQL_HOST,
  port: parseInt(process.env.MYSQL_PORT!, 10), // env 全是 string，数值在这转
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DB,
}));
