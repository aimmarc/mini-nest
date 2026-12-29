export function Render(): MethodDecorator {
  return (target, propertyKey, descriptor) => {
    return descriptor;
  };
}
