/**
 * 07 — 原生路由写法（无装饰器基线）
 *
 * 用最朴素的方式实现路由：一个 Router 类 + 手动注册 get/post/put/delete/patch。
 * 这是装饰器版的「对照基线」——注意看每个路由都要手动登记、路径要手动拼，
 * 装饰器版的目标就是把这些机械劳动自动化（实现提示见文件末尾，留给你自己写）。
 */

// ── 1. 路由表：原生写法的核心就是数组 + 遍历匹配 ────────────

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';

interface Ctx {
  params: Record<string, string>; // 路径参数，如 /users/:id 里的 id
  body: any;                      // 请求体（演示用）
}

interface RouteDef {
  method: HttpMethod;
  path: string;                   // 注册时的原始路径，如 /users/:id
  handler: (ctx: Ctx) => any;
}

class Router {
  private routes: RouteDef[] = [];

  // ── 2. 五个 HTTP 方法各一个注册入口（原生写法的重复劳动） ──

  get(path: string, handler: (ctx: Ctx) => any) { this.add('GET', path, handler); }
  post(path: string, handler: (ctx: Ctx) => any) { this.add('POST', path, handler); }
  put(path: string, handler: (ctx: Ctx) => any) { this.add('PUT', path, handler); }
  delete(path: string, handler: (ctx: Ctx) => any) { this.add('DELETE', path, handler); }
  patch(path: string, handler: (ctx: Ctx) => any) { this.add('PATCH', path, handler); }

  private add(method: HttpMethod, path: string, handler: (ctx: Ctx) => any) {
    this.routes.push({ method, path, handler });
  }

  // ── 3. 分发：匹配「方法 + 路径」，支持 :param 路径参数 ─────

  handle(method: HttpMethod, path: string, body?: any): string {
    const segments = path.split('/');

    for (const route of this.routes) {
      if (route.method !== method) continue;

      const pattern = route.path.split('/');
      if (pattern.length !== segments.length) continue;

      // 逐段比对：静态段必须相等，:xxx 段捕获为路径参数
      const params: Record<string, string> = {};
      let matched = true;
      for (let i = 0; i < pattern.length; i++) {
        if (pattern[i].startsWith(':')) {
          params[pattern[i].slice(1)] = segments[i];
        } else if (pattern[i] !== segments[i]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        const result = route.handler({ params, body });
        return `${method} ${path} -> ${JSON.stringify(result)}`;
      }
    }
    return `${method} ${path} -> 404 Not Found`;
  }
}

// ── 4. 使用：像「手动版控制器」一样注册所有路由 ────────────
// 原生写法的痛点全在这：每个路由一行手动登记，base path 手动拼。

const router = new Router();

// 模拟数据
const users = [
  { id: 1, name: '小明' },
  { id: 2, name: '小红' },
];

router.get('/users', () => users);
router.get('/users/:id', (ctx) => users.find((u) => u.id === Number(ctx.params.id)) ?? '用户不存在');
router.post('/users', (ctx) => ({ created: true, user: ctx.body }));
router.put('/users/:id', (ctx) => ({ updated: ctx.params.id, user: ctx.body }));
router.delete('/users/:id', (ctx) => ({ deleted: ctx.params.id }));
router.patch('/users/:id', (ctx) => ({ patched: ctx.params.id, fields: Object.keys(ctx.body ?? {}) }));

// ── 5. 模拟请求分发 ────────────────────────────────────────

console.log('[07] 原生路由演示：');
console.log(' ', router.handle('GET', '/users'));
console.log(' ', router.handle('GET', '/users/1'));
console.log(' ', router.handle('POST', '/users', { id: 3, name: '小刚' }));
console.log(' ', router.handle('PUT', '/users/2', { name: '小红改名' }));
console.log(' ', router.handle('DELETE', '/users/2'));
console.log(' ', router.handle('PATCH', '/users/1', { name: 'x' }));
console.log(' ', router.handle('GET', '/nope')); // 404
console.log(' ', router.handle('POST', '/users/1')); // 方法不匹配也 404

export { Router };

/* ─────────────────────────────────────────────────────────────
 * 🎯 留给你的练习：把上面第 4 节的「手动登记」变成装饰器声明
 *
 * 目标写法（仿 NestJS）：
 *
 *   @Controller('/users')
 *   class UserController {
 *     @Get('/')        list()  { return users; }
 *     @Get('/:id')     detail(@Param('id') id: string) { ... }
 *     @Post('/')       create(ctx) { ... }
 *     @Put('/:id')     update(ctx) { ... }
 *     @Delete('/:id')  remove(ctx) { ... }
 *     @Patch('/:id')   patch(ctx) { ... }
 *   }
 *
 * 实现提示（对照示例 01/02/05 已学的知识）：
 *   1. 方法装饰器工厂 @Get(path) / @Post(path) / ...：把
 *      { method, path, handlerName } 存进类上的元数据（Reflect.defineMetadata）。
 *   2. 类装饰器 @Controller(base)：把基础路径也存进元数据。
 *   3. Router.register(controllerClass)：读元数据，new 出实例，
 *      拼出完整路径后复用本文件的匹配逻辑（handle/逐段比对可原样搬）。
 *   4. 验收标准：Router 里不再出现 router.get(...) 这类手动注册。
 * ───────────────────────────────────────────────────────────── */
