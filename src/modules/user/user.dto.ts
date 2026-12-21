import { Type } from "class-transformer";
import { IsInt, IsNotEmpty, IsOptional, IsString, ValidateIf } from "class-validator";

export class UserLoginDto {
  @IsNotEmpty()
  @IsString()
  phoneNumber!: string;
  @ValidateIf((o: UserLoginDto) => !o.validCode) // validCode 缺席时才校验本字段
  @IsString()
  @IsNotEmpty()
  password?: string;

  @ValidateIf((o: UserLoginDto) => !o.password) // password 缺席时才校验本字段
  @IsString()
  @IsNotEmpty()
  validCode?: string;
}

export class UserInfoDto {
  @IsNotEmpty()
  @IsString()
  memberId!: string;
  @Type(() => Number)
  @IsInt()
  @IsOptional()
  isValid?: number;
}
