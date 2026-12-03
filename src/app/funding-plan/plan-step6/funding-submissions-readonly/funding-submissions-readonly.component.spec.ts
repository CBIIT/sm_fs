import { CommonModule } from '@angular/common';
import { ComponentFixture, discardPeriodicTasks, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { DataTablesModule } from 'angular-datatables';
import { NgbCollapseModule, NgbTooltipModule } from '@ng-bootstrap/ng-bootstrap';
import { NGXLogger } from 'ngx-logger';
import { AppPropertiesService } from '@cbiit/i2ecui-lib';
import { FundingSubmissionListGrantDto } from '@cbiit/i2efsws-lib';
import { PlanModel } from '../../../model/plan/plan-model';
import { FullGrantNumberCellRendererComponent } from '../../../table-cell-renderers/full-grant-number-renderer/full-grant-number-cell-renderer.component';
import { FundingSubmissionsReadonlyComponent } from './funding-submissions-readonly.component';

require('datatables.net');

describe('FundingSubmissionsReadonlyComponent', () => {
  let fixture: ComponentFixture<FundingSubmissionsReadonlyComponent>;
  let component: FundingSubmissionsReadonlyComponent;

  const grant: FundingSubmissionListGrantDto = {
    applId: 123,
    grantNumber: '1R21CA305408-01',
    docDecision: 'Pay',
    nciDecision: 'Approve',
    nciDecisionByName: 'Mary Jones',
    nciDecisionDate: new Date(2026, 9, 25),
    docRecommendedReductionPct: 17,
    docRecommendedAmount: 501000,
    docPriority: 25,
    docNciSelectionName: 'DOC',
    annualOrMyf: 'MYF'
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      declarations: [FundingSubmissionsReadonlyComponent, FullGrantNumberCellRendererComponent],
      imports: [CommonModule, DataTablesModule, NgbCollapseModule, NgbTooltipModule],
      providers: [
        { provide: NGXLogger, useValue: { error: jasmine.createSpy('error') } },
        { provide: AppPropertiesService, useValue: { getProperty: () => 'https://example.test/grant/' } },
        { provide: PlanModel, useValue: { allGrants: [
          { applId: 123, fullGrantNum: grant.grantNumber, selected: true },
          { applId: 456, fullGrantNum: '1R01CA000456-01', selected: false }
        ] } }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(FundingSubmissionsReadonlyComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => fixture.destroy());

  function render(): void {
    fixture.detectChanges();
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
  }

  function cells(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('tbody tr:first-child td'))
      .map((cell: HTMLElement) => cell.textContent.trim());
  }

  it('renders the eight screenshot columns and the existing grant links', fakeAsync(() => {
    fixture.componentRef.setInput('grants', [grant]);
    render();

    expect(cells()).toEqual([
      grant.grantNumber, 'Pay', 'Approved by Mary Jones on 10/25/2026',
      '17% Cut', '$501,000', '25', 'DOC', 'MYF'
    ]);
    const link: HTMLAnchorElement = fixture.nativeElement.querySelector('tbody td a');
    expect(link.href).toBe('https://example.test/grant/123');
    expect(fixture.nativeElement.querySelector('tbody .egrants-icon')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('tbody .fa-university')).toBeTruthy();
    expect(component.dtOptions.columns.map(column => column.title)).toEqual([
      'Grant Number', 'DOC Decision', 'NCI Director Decision', 'DOC % Red',
      'DOC Rec $', 'DOC Priority', 'DOC / NCI Decision', 'Annual/MYF'
    ]);
    expect(fixture.nativeElement.querySelector('.dataTables_filter')).toBeNull();
    expect(fixture.nativeElement.querySelector('.dataTables_paginate')).toBeNull();
  }));

  it('uses selected plan grants and displays None for missing submission values', fakeAsync(() => {
    render();
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBe(1);
    expect(cells()).toEqual([grant.grantNumber, 'None', 'None', 'None', 'None', 'None', 'None', 'None']);
  }));

  it('preserves zeros and escapes values when the input rows are replaced', fakeAsync(() => {
    fixture.componentRef.setInput('grants', [grant]);
    render();
    fixture.componentRef.setInput('grants', [{
      ...grant, docDecision: '<strong>Pay</strong>', docRecommendedAmount: 0,
      docRecommendedReductionPct: 0, docPriority: 0
    }]);
    render();
    expect(cells().slice(3, 6)).toEqual(['0% Cut', '$0', '0']);
    expect(cells()[1]).toBe('<strong>Pay</strong>');
    expect(fixture.nativeElement.querySelector('tbody strong')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('.dataTables_wrapper').length).toBe(1);
  }));

  it('shows an empty state for an explicitly empty input', fakeAsync(() => {
    fixture.componentRef.setInput('grants', []);
    render();
    expect(cells()).toEqual(['No funding submissions available.']);
  }));

  it('collapses and expands the table from its accessible toggle', fakeAsync(() => {
    render();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    button.click();
    render();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(component.collapsed).toBeTrue();
    button.click();
    render();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(component.collapsed).toBeFalse();
    discardPeriodicTasks();
  }));
});