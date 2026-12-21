import { Inject, Injectable, HttpError } from "../../libs/nest";
import { PrismaClient } from "../../generated/prisma/client";
import type { UserModel } from "../../generated/prisma/models/User";

/**
 * 数据访问层：经 PrismaClient 走 ORM（对比裸 mysql2 的手写 SQL 形态）。
 * PrismaClient 是类型空间的类（生成的 TS），编译后 paramtypes 仍在，但 token 是
 * 字符串——构造器依赖显式 @Inject（显式 token 优先于类型反射）。
 * SQL 全部由 Prisma 按模型生成，参数化由驱动保证，无手写拼接注入面。
 */
@Injectable()
export class DatabaseRepository {
  constructor(@Inject("PRISMA_CLIENT") private readonly prisma: PrismaClient) {}

  /** 连通性探针：$queryRaw 逃生舱，SELECT 1 验证链路 */
  async ping(): Promise<{ ok: number }> {
    const rows = await this.prisma.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`;
    // mariadb 驱动对整型返回 BigInt，JSON 序列化不了，转 Number
    return { ok: Number(rows[0].ok) };
  }

  /** 插入：create 返回完整行，insertId 对应自增 id 字段 */
  async insertUser(input: {
    name: string;
    email: string;
    age?: number;
  }): Promise<{ id: number }> {
    const user = await this.prisma.user.create({
      data: { name: input.name, email: input.email, age: input.age ?? null },
    });
    return { id: user.id };
  }

  /** 分页查询：findMany + count 两次往返（对比裸 SQL 单条 LIMIT/OFFSET 的取舍） */
  async listUsers(page: number, pageSize: number): Promise<{
    list: UserModel[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    const [list, total] = await Promise.all([
      this.prisma.user.findMany({
        orderBy: { id: "desc" },
        take: pageSize,
        skip: (page - 1) * pageSize,
      }),
      this.prisma.user.count(),
    ]);
    return { list, total, page, pageSize };
  }

  /** 单查：缺席语义由 Repository 判定并抛 404（数据不存在是业务事实，不是 400） */
  async getUserById(id: number): Promise<UserModel> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) {
      throw new HttpError(404, `用户 ${id} 不存在`);
    }
    return user;
  }
}
