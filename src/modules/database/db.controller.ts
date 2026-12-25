import { Body, Controller, Get, Param, Post, Query, UseInterceptors } from "../../libs/nest";
import { CacheInterceptor } from "../cache/cache.interceptor";
import { CacheKey, CacheTTL } from "../cache/cache.decorators";
import { PipeToIntTransform } from "../user/user.pipes";
import { CreateUserDto, ListUsersQueryDto } from "./db.dto";
import { DatabaseRepository } from "./db.repository";

/**
 * 数据库演示端点：
 * - GET  /db/ping          连通性探针（SELECT 1）
 * - POST /db/users         插入（@Body + DTO 校验）
 * - GET  /db/users         分页查询（@Query + DTO 校验，@Type 转换先于校验）
 * - GET  /db/users/:id     单查（@Param + 管道转整数，缺席 404）
 */
@Controller("/db")
export class DbController {
  constructor(private readonly repo: DatabaseRepository) {}

  @Get("/ping")
  async ping() {
    return { code: 200, data: await this.repo.ping() };
  }

  @Post("/users")
  async createUser(@Body() dto: CreateUserDto) {
    return { code: 200, data: await this.repo.insertUser(dto) };
  }

  /**
   * 真实查询缓存样本：分页查库 + 声明式缓存。
   *
   * 动态 key 把整个 query 序列化进 key——page/pageSize 各组合独立缓存；
   * servedAt 在命中时不变，是"handler 未执行、省掉一次真实 SQL"的铁证。
   *
   * 代价（教学点）：缓存的是查询快照，插入新数据后 10s 内同分页仍 HIT 旧列表——
   * 这是查询缓存的固有滞后。工程上写路径要主动失效（repo.del 对应 key）或接受短 TTL。
   *
   * 验证脚本：
   * curl -i "http://localhost:3000/db/users?page=1&pageSize=5"   # MISS，记下 servedAt
   * curl -i "http://localhost:3000/db/users?page=1&pageSize=5"   # HIT，servedAt 不变（没查库）
   * curl    "http://localhost:3000/db/users?page=2&pageSize=5"   # MISS（key 不同）
   * curl -X POST http://localhost:3000/db/users -H "content-type: application/json" \
   *      -d '{"name":"新用户","email":"new@t.cn"}'              # 插入新数据
   * curl -i "http://localhost:3000/db/users?page=1&pageSize=5"   # 10s 内仍 HIT 旧列表（滞后窗口）
   */
  @Get("/users")
  @UseInterceptors(CacheInterceptor)
  @CacheKey((ctx) => `db-users:${JSON.stringify(ctx.query)}`)
  @CacheTTL(10)
  async listUsers(@Query() query: ListUsersQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const result = await this.repo.listUsers(page, pageSize);
    return {
      code: 200,
      data: { ...result, page, pageSize, servedAt: Date.now() },
    };
  }

  @Get("/users/:id")
  async getUser(@Param("id", new PipeToIntTransform()) id: number) {
    // 管道转换先于一切：非数字输入在这里就已经 400，到不了 Repository
    return { code: 200, data: await this.repo.getUserById(id) };
  }
}
