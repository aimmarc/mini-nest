import { Type } from "class-transformer";
import {
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
} from "class-validator";

/** POST /db/users 请求体：插入校验（age 缺席合法，存在则必须整数区间内） */
export class CreateUserDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsEmail()
  email!: string;

  @Type(() => Number) // env/JSON 到达时可能是 string，转换先于校验
  @IsInt()
  @Min(0)
  @Max(150)
  @IsOptional()
  age?: number;
}

/** GET /db/users 分页查询串：query 全是 string，必须 @Type 先转 */
export class ListUsersQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  pageSize?: number;
}
