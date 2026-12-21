import { Body, Controller, Get, Param, Post, Query } from "../../libs/nest";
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

  @Get("/users")
  async listUsers(@Query() query: ListUsersQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    return { code: 200, data: await this.repo.listUsers(page, pageSize) };
  }

  @Get("/users/:id")
  async getUser(@Param("id", new PipeToIntTransform()) id: number) {
    // 管道转换先于一切：非数字输入在这里就已经 400，到不了 Repository
    return { code: 200, data: await this.repo.getUserById(id) };
  }
}
