/**
 * 入口：统一 import reflect-metadata（必须放最顶部，全局打一次补丁），
 * 然后按学习路径逐个执行示例。
 *
 * 单独运行某个示例：npm run build && node dist/examples/04-parameter-decorator.js
 * 注意：单独运行示例文件时没有本入口的补丁，需要 reflect-metadata 的示例
 * 已在文件内自行 import，可放心单跑。
 */

import 'reflect-metadata';

import './examples/01-class-decorator';
console.log('---\n');
import './examples/02-method-decorator';
console.log('---\n');
import './examples/03-property-decorator';
console.log('---\n');
import './examples/04-parameter-decorator';
console.log('---\n');
import './examples/05-metadata';
console.log('---\n');
import './examples/06-simple-di';
console.log('---\n');
import './examples/07-native-router';
