import { CommonModule } from '@angular/common';
import { ComponentFixture, discardPeriodicTasks, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { DataTablesModule } from 'angular-datatables';
import { NgbCollapseModule, NgbTooltipModule } from '@ng-bootstrap/ng-bootstrap';
import { NGXLogger } from 'ngx-logger';
import { Observable, of, Subject } from 'rxjs';
import { AppPropertiesService } from '@cbiit/i2ecui-lib';
import { FundingSubmissionListGrantDto, FundingSubmissionsService } from '@cbiit/i2efsws-lib';
import { PlanModel } from '../../../model/plan/plan-model';
import { FullGrantNumberCellRendererComponent } from '../../../table-cell-renderers/full-grant-number-renderer/full-grant-number-cell-renderer.component';
import { NciDecisionCellRendererComponent } from '../../../table-cell-renderers/nci-decision-cell-renderer/nci-decision-cell-renderer.component';
import { FundingSubmissionsReadonlyComponent } from './funding-submissions-readonly.component';

require('datatables.net');

describe('FundingSubmissionsReadonlyComponent', () => {
  let fixture: ComponentFixture<FundingSubmissionsReadonlyComponent>;
  let component: FundingSubmissionsReadonlyComponent;
  let service: jasmine.SpyObj<{
    getPfrListGrants: (applIds: number[]) => Observable<FundingSubmissionListGrantDto[]>;
  }>;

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
    service = jasmine.createSpyObj('FundingSubmissionsService', ['getPfrListGrants']);
    service.getPfrListGrants.and.returnValue(of([]));
    await TestBed.configureTestingModule({
      declarations: [FundingSubmissionsReadonlyComponent, FullGrantNumberCellRendererComponent, NciDecisionCellRendererComponent],
      imports: [CommonModule, DataTablesModule, NgbCollapseModule, NgbTooltipModule],
      providers: [
        { provide: FundingSubmissionsService, useValue: service },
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
      '17%', '$501,000', '25', 'DOC', 'MYF'
    ]);
    const link: HTMLAnchorElement = fixture.nativeElement.querySelector('tbody td a');
    expect(link.href).toBe('https://example.test/grant/123');
    expect(fixture.nativeElement.querySelector('tbody .egrants-icon')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('tbody .fa-university')).toBeTruthy();
    expect(component.dtOptions.columns[2].ngTemplateRef.ref).toBe(component.nciDecisionRenderer);
    expect(fixture.nativeElement.querySelector('tbody app-nci-decision-cell-renderer').textContent.trim())
      .toBe('Approved by Mary Jones on 10/25/2026');
    expect(component.dtOptions.columns.map(column => column.title)).toEqual([
      'Grant Number', 'DOC Decision', 'NCI Director Decision', 'DOC % Red',
      'DOC Rec $', 'DOC Priority', 'DOC / NCI Decision', 'Annual/MYF'
    ]);
    expect(fixture.nativeElement.querySelector('.dataTables_filter')).toBeNull();
    expect(fixture.nativeElement.querySelector('.dataTables_paginate')).toBeNull();
  }));

  it('uses selected plan grants and displays None for missing submission values', fakeAsync(() => {
    render();
    expect(service.getPfrListGrants).toHaveBeenCalledOnceWith([123]);
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBe(1);
    expect(cells()).toEqual([grant.grantNumber, 'None', 'None', 'None', 'None', 'None', 'None', 'None']);
    expect(fixture.nativeElement.querySelector('tbody app-nci-decision-cell-renderer')).toBeNull();
  }));

  for (const nciDecision of [null, undefined, '', '   ']) {
    it(`leaves the NCI Director Decision blank for a list membership with decision ${JSON.stringify(nciDecision)}`, fakeAsync(() => {
      service.getPfrListGrants.and.returnValue(of([{
        applId: grant.applId,
        listId: 10,
        nciDecision: nciDecision as FundingSubmissionListGrantDto.NciDecisionEnum
      }]));
      render();

      expect(cells()).toEqual([grant.grantNumber, 'None', '', 'None', 'None', 'None', 'None', 'None']);
      expect(fixture.nativeElement.querySelector('tbody app-nci-decision-cell-renderer').textContent.trim()).toBe('');
    }));
  }

  it('refreshes the table with every returned membership and retains grants without memberships', fakeAsync(() => {
    const response = new Subject<FundingSubmissionListGrantDto[]>();
    service.getPfrListGrants.and.returnValue(response);
    TestBed.inject(PlanModel).allGrants[1].selected = true;
    render();
    expect(service.getPfrListGrants).toHaveBeenCalledOnceWith([123, 456]);

    response.next([{ ...grant, listId: 10 }, { ...grant, listId: 20, nciDecision: null }]);
    render();

    const rows: HTMLTableRowElement[] = Array.from(fixture.nativeElement.querySelectorAll('tbody tr'));
    expect(rows.length).toBe(3);
    expect(cells()).toEqual([
      grant.grantNumber, 'Pay', 'Approved by Mary Jones on 10/25/2026',
      '17%', '$501,000', '25', 'DOC', 'MYF'
    ]);
    expect(rows[1].cells[2].textContent.trim()).toBe('');
    expect(Array.from(rows[2].cells).map(cell => cell.textContent.trim())).toEqual([
      '1R01CA000456-01', 'None', 'None', 'None', 'None', 'None', 'None', 'None'
    ]);
    expect(fixture.nativeElement.querySelectorAll('.dataTables_wrapper').length).toBe(1);
  }));

  it('does not request memberships when no plan grants are selected', fakeAsync(() => {
    TestBed.inject(PlanModel).allGrants.forEach(planGrant => planGrant.selected = false);
    render();
    expect(service.getPfrListGrants).not.toHaveBeenCalled();
    expect(cells()).toEqual(['No funding submissions available.']);
  }));

  it('cancels the membership request on destruction', fakeAsync(() => {
    const response = new Subject<FundingSubmissionListGrantDto[]>();
    service.getPfrListGrants.and.returnValue(response);
    render();
    expect(response.observed).toBeTrue();
    fixture.destroy();
    expect(response.observed).toBeFalse();
  }));

  it('preserves zeros and escapes values when the input rows are replaced', fakeAsync(() => {
    fixture.componentRef.setInput('grants', [grant]);
    render();
    fixture.componentRef.setInput('grants', [{
      ...grant, docDecision: '<strong>Pay</strong>', docRecommendedAmount: 0,
      docRecommendedReductionPct: 0, docPriority: 0
    }]);
    render();
    expect(cells().slice(3, 6)).toEqual(['0%', '$0', '0']);
    expect(cells()[1]).toBe('<strong>Pay</strong>');
    expect(fixture.nativeElement.querySelector('tbody strong')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('.dataTables_wrapper').length).toBe(1);
  }));

  it('shows an empty state for an explicitly empty input', fakeAsync(() => {
    fixture.componentRef.setInput('grants', []);
    render();
    expect(service.getPfrListGrants).not.toHaveBeenCalled();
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