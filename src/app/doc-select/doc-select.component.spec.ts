import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { of } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { NgSelectComponent, NgSelectModule } from '@ng-select/ng-select';
import { LookupsControllerService } from '@cbiit/i2ecommonws-lib';
import { NGXLogger } from 'ngx-logger';

import { DocSelectComponent } from './doc-select.component';

@Component({
  template: '<form #form="ngForm"><app-doc-select></app-doc-select></form>'
})
class DocSelectHostComponent {}

describe('DocSelectComponent', () => {
  let component: DocSelectComponent;
  let fixture: ComponentFixture<DocSelectHostComponent>;
  let lookupsControllerServiceSpy: jasmine.SpyObj<LookupsControllerService>;
  let loggerSpy: jasmine.SpyObj<NGXLogger>;

  const mockDocs = [
    { abbreviation: 'DCP', description: 'Division of Cancer Prevention' },
    { abbreviation: 'DCTD', description: 'Division of Cancer Treatment and Diagnosis' },
  ];

  beforeEach(async () => {
    lookupsControllerServiceSpy = jasmine.createSpyObj('LookupsControllerService', ['getNciDocs']);
    lookupsControllerServiceSpy.getNciDocs.and.returnValue(of(mockDocs) as any);
    loggerSpy = jasmine.createSpyObj('NGXLogger', ['info', 'error', 'warn', 'debug']);

    await TestBed.configureTestingModule({
      imports: [FormsModule, NgSelectModule],
      declarations: [DocSelectComponent, DocSelectHostComponent],
      providers: [
        { provide: LookupsControllerService, useValue: lookupsControllerServiceSpy },
        { provide: NGXLogger, useValue: loggerSpy },
      ],
    }).compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(DocSelectHostComponent);
    component = fixture.debugElement.query(By.directive(DocSelectComponent)).componentInstance;
  });

  it('should create', () => {
    fixture.detectChanges();
    expect(component).toBeTruthy();
  });

  it('should call getNciDocs and populate docs on init', () => {
    fixture.detectChanges();
    expect(lookupsControllerServiceSpy.getNciDocs).toHaveBeenCalled();
    expect(component.docs).toEqual(mockDocs);
  });

  it('uses single-select mode and displays an existing array selection', async () => {
    component.maxSelection = 1;
    component.selectedValue = ['DCP'];
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const select: NgSelectComponent = fixture.debugElement.query(By.directive(NgSelectComponent)).componentInstance;
    expect(select.multiple).toBeFalse();
    expect(component.dropdownValue).toBe('DCP');
    expect(fixture.nativeElement.querySelector('.ng-value-label').textContent).toContain('DCP');
  });

  it('preserves multiple selections and applies the configured selection limit', () => {
    component.maxSelection = 2;
    component.selectedValue = ['DCP', 'DCTD'];
    fixture.detectChanges();
    const select: NgSelectComponent = fixture.debugElement.query(By.directive(NgSelectComponent)).componentInstance;
    expect(select.multiple).toBeTrue();
    expect(select.maxSelectedItems).toBe(2);
    expect(component.dropdownValue).toEqual(['DCP', 'DCTD']);
  });
});
