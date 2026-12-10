import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule, NgModel } from '@angular/forms';
import { By } from '@angular/platform-browser';
import { NgSelectComponent, NgSelectModule } from '@ng-select/ng-select';
import { DropdownOption } from '../shared/dropdown-option';
import { DropdownDirective } from '../shared/dropdown.directive';
import { UserSelectChangeDirective } from './user-select-change.directive';

@Component({
  template: `<ng-select appDropdown appUserSelectChange name="choice" [ngModel]="value"
    [items]="options" bindLabel="text" bindValue="id" [clearable]="true"
    (appUserSelectChange)="onUserChange($event)"></ng-select>`
})
class SelectHostComponent {
  value: string | null = null;
  options: DropdownOption[] = [{ id: 'DOC', text: 'DOC' }, { id: 'NCI', text: 'NCI' }];
  changes: Array<string | null> = [];

  onUserChange(value: string | null): void {
    this.value = value;
    this.changes.push(value);
  }
}

describe('UserSelectChangeDirective', () => {
  let fixture: ComponentFixture<SelectHostComponent>;
  let host: SelectHostComponent;
  let select: NgSelectComponent;

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function choose(text: string): void {
    select.open();
    fixture.detectChanges();
    const option = Array.from(fixture.nativeElement.querySelectorAll('.ng-option'))
      .find((element: HTMLElement) => element.textContent.trim() === text) as HTMLElement;
    expect(option).withContext(`Rendered option ${text}`).toBeTruthy();
    option.click();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FormsModule, NgSelectModule, DropdownDirective],
      declarations: [SelectHostComponent, UserSelectChangeDirective]
    }).compileComponents();
    fixture = TestBed.createComponent(SelectHostComponent);
    host = fixture.componentInstance;
    await render();
    select = fixture.debugElement.query(By.directive(NgSelectComponent)).componentInstance;
  });

  it('ignores binding and options changes but reports user selection and clearing', async () => {
    host.value = 'DOC';
    host.options = [...host.options];
    await render();
    expect(host.changes).toEqual([]);
    choose('NCI');
    expect(host.value).toBe('NCI');
    await render();
    (fixture.nativeElement.querySelector('.ng-clear-wrapper') as HTMLElement)
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(host.value).toBeNull();
    expect(host.changes).toEqual(['NCI', null]);
  });

  it('matches numeric and string IDs without equating a blank selection to zero', () => {
    expect(select.compareWith({ id: 42 }, '42')).toBeTrue();
    expect(select.compareWith({ id: '42' }, 42)).toBeTrue();
    expect(select.compareWith({ id: 0 }, null)).toBeFalse();
    expect(select.compareWith({ id: '' }, null)).toBeFalse();
  });

  it('detaches its output listener when the component is destroyed', () => {
    const model = fixture.debugElement.query(By.directive(NgModel)).injector.get(NgModel);
    fixture.destroy();
    model.update.emit('NCI');
    expect(host.changes).toEqual([]);
  });

  it('preserves a bound selection when options change before a user edit', async () => {
    host.value = 'DOC';
    await render();
    host.options = [...host.options, { id: 'OTHER', text: 'Other' }];
    await render();
    expect(host.value).toBe('DOC');
    expect(host.changes).toEqual([]);
    choose('NCI');
    expect(host.changes).toEqual(['NCI']);
  });

  it('resolves the selected ACTCD label without recording a user edit', async () => {
    host.value = 'ACTCD';
    host.options = [{ id: 'ACTCD', text: 'ACTCD (unresolved)' }];
    await render();
    expect(fixture.nativeElement.querySelector('.ng-value-label').textContent).toContain('ACTCD (unresolved)');
    host.options = [{ id: 'R01R37', text: 'R01/R37' }, { id: 'ACTCD', text: 'P01' }];
    await render();
    expect(fixture.nativeElement.querySelector('.ng-value-label').textContent).toContain('P01');
    expect(host.value).toBe('ACTCD');
    expect(host.changes).toEqual([]);
  });
});