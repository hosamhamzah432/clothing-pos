// Whether the till has a sale in progress, so switching shop can warn first.
let busy = false;

export function setCartBusy(value: boolean): void {
  busy = value;
}

export function cartBusy(): boolean {
  return busy;
}
