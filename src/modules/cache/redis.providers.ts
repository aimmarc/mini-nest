import { Inject, Injectable } from "../../libs/nest";

export function RedisInitFake(option: any) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      console.log("option::::", option);
      resolve("ok");
    }, 100);
  });
}

export class RedisCacheRepo {
  data = 1;

  set() {}

  get(key: any) {}
}

export class TestClassToken {}
