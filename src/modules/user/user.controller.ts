import { Body, Controller, Get, Post, Query } from "../../libs/nest";
import { UserInfoDto, UserLoginDto } from "./user.dto";
import { PipeToIntTransform } from "./user.pipes";

@Controller("/user")
export class UserController {
  @Post("/login")
  login(@Body() body: UserLoginDto) {
    console.log(body);
    return {
      code: 200,
      data: "ok！",
    };
  }

  @Get("/userinfo")
  userinfo(
    @Query() query: UserInfoDto,
    @Query("isValid", new PipeToIntTransform()) isValid: number,
  ) {
    console.log("query", query, isValid, typeof isValid);
    return {
      code: 200,
      data: {
        username: "admin",
        age: 11,
        isValid: 1,
      },
    };
  }
}
