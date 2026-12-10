import { Directive, EventEmitter, HostListener, Output } from '@angular/core';

@Directive({
  selector: 'ng-select[appUserSelectChange]'
})
export class UserSelectChangeDirective {
  @Output() appUserSelectChange = new EventEmitter<string | null>();
  @HostListener('ngModelChange', ['$event'])
  onSelection(value: string | number | null): void {
    this.appUserSelectChange.emit(value == null || value === '' ? null : String(value));
  }
}
