import { Directive } from '@angular/core';
import { NgSelectComponent } from '@ng-select/ng-select';

@Directive({ selector: 'ng-select[appDropdown]', standalone: true })
export class DropdownDirective {
  constructor(select: NgSelectComponent) {
    select.clearable = false;
    select.compareWith = (option: unknown, value: unknown): boolean => {
      const optionId = option && typeof option === 'object' && 'id' in option ? option.id : option;
      const valueId = value && typeof value === 'object' && 'id' in value ? value.id : value;
      return optionId != null && valueId != null ? String(optionId) === String(valueId) : optionId === valueId;
    };
  }
}