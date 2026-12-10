import { CommonModule } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgbCollapseModule } from '@ng-bootstrap/ng-bootstrap';
import { NGXLogger } from 'ngx-logger';
import { Observable, Subject } from 'rxjs';
import { FundingSubmissionListGrantDto, FundingSubmissionsService } from '@cbiit/i2efsws-lib';
import { FundingSubmissionComponent } from './funding-submission.component';

describe('FundingSubmissionComponent', () => {
  let fixture: ComponentFixture<FundingSubmissionComponent>;
  let component: FundingSubmissionComponent;
  let service: jasmine.SpyObj<{
    getPfrListGrants: (applIds: number[]) => Observable<FundingSubmissionListGrantDto[]>;
  }>;
  let response: Subject<FundingSubmissionListGrantDto[]>;
  const membership: FundingSubmissionListGrantDto = {
    applId: 100, listId: 10, docDecision: 'Pay', nciDecision: 'Approve',
    nciDecisionByName: 'Mary Jones', nciDecisionDate: new Date(2026, 9, 25),
    docRecommendedReductionPct: 17, docRecommendedAmount: 501000,
    docPriority: 5, docNciSelectionName: 'DOC', annualOrMyf: 'MYF'
  };

  beforeEach(async () => {
    response = new Subject<FundingSubmissionListGrantDto[]>();
    service = jasmine.createSpyObj('FundingSubmissionsService', ['getPfrListGrants']);
    service.getPfrListGrants.and.returnValue(response);
    await TestBed.configureTestingModule({
      declarations: [FundingSubmissionComponent],
      imports: [CommonModule, NgbCollapseModule],
      providers: [
        { provide: NGXLogger, useValue: jasmine.createSpyObj('NGXLogger', ['error']) },
        { provide: FundingSubmissionsService, useValue: service }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(FundingSubmissionComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('applId', 100);
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  function cellValues(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('tbody td') as NodeListOf<HTMLTableCellElement>)
      .map(cell => cell.textContent.trim());
  }

  it('loads the current application and renders the endpoint values', () => {
    expect(service.getPfrListGrants).toHaveBeenCalledOnceWith([100]);
    expect(fixture.nativeElement.textContent).toContain('Loading funding submissions...');
    expect(fixture.nativeElement.querySelector('table')).toBeNull();
    response.next([membership]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('thead th').length).toBe(7);
    expect(cellValues()).toEqual([
      'Pay', 'Approved by Mary Jones on 10/25/2026', '17% Cut', '$501,000', '5', 'DOC', 'MYF'
    ]);
  });

  it('toggles the collapsed state and accessible label', () => {
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-expanded')).toBe('true');
    button.click();
    fixture.detectChanges();
    expect(component.collapsed).toBeTrue();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('Show funding submissions');
    button.click();
    fixture.detectChanges();
    expect(component.collapsed).toBeFalse();
    expect(button.getAttribute('aria-label')).toBe('Hide funding submissions');
  });

  it('preserves zero values returned by the endpoint', () => {
    response.next([{
      docDecision: 'Do Not Pay', docRecommendedReductionPct: 0, docRecommendedAmount: 0, docPriority: 0
    }]);
    fixture.detectChanges();
    expect(cellValues()).toEqual(['Do Not Pay', '', '0% Cut', '$0', '0', 'None', 'None']);
  });

  it('shows missing fields without retaining sample values', () => {
    response.next([{ applId: 100, listId: 10 }]);
    fixture.detectChanges();
    expect(cellValues()).toEqual(['None', '', 'None', 'None', 'None', 'None', 'None']);
  });

  for (const decision of [null, undefined]) {
    it(`leaves an undecided membership blank for ${decision} alongside a decided membership`, () => {
      response.next([{ ...membership, nciDecision: decision }, { ...membership, listId: 20 }]);
      fixture.detectChanges();
      const rows = fixture.nativeElement.querySelectorAll('tbody tr') as NodeListOf<HTMLTableRowElement>;
      expect(rows[0].cells[1].textContent.trim()).toBe('');
      expect(rows[0].cells[0].textContent.trim()).toBe('Pay');
      expect(rows[1].cells[1].textContent.trim()).toBe('Approved by Mary Jones on 10/25/2026');
    });
  }

  it('renders every active list membership for the same application in response order', () => {
    response.next([membership, { ...membership, listId: 20, docPriority: 8 }]);
    fixture.detectChanges();
    const rows = fixture.nativeElement.querySelectorAll('tbody tr') as NodeListOf<HTMLTableRowElement>;
    expect(rows.length).toBe(2);
    expect(Array.from(rows).map(row => row.getAttribute('data-list-id'))).toEqual(['10', '20']);
    expect(rows[1].cells[4].textContent.trim()).toBe('8');
  });

  it('shows None in every submission column for an empty response', () => {
    response.next([]);
    fixture.detectChanges();
    expect(component.loading).toBeFalse();
    expect(component.submissions).toEqual([]);
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBe(1);
    expect(cellValues()).toEqual(Array(7).fill('None'));
    expect(fixture.nativeElement.querySelector('tbody tr').hasAttribute('data-list-id')).toBeFalse();
  });

  it('does not display a grant number even when returned by the endpoint', () => {
    response.next([{ ...membership, grantNumber: '1R01CA654321-01' }]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Grant Number');
    expect(fixture.nativeElement.textContent).not.toContain('1R01CA654321-01');
  });

  it('cancels the previous request and clears old rows when the application changes', () => {
    response.next([membership]);
    const nextResponse = new Subject<FundingSubmissionListGrantDto[]>();
    service.getPfrListGrants.and.returnValue(nextResponse);
    fixture.componentRef.setInput('applId', 200);
    fixture.detectChanges();
    expect(response.observed).toBeFalse();
    expect(component.submissions).toEqual([]);
    expect(service.getPfrListGrants).toHaveBeenCalledWith([200]);
    response.next([membership]);
    expect(component.submissions).toEqual([]);
    nextResponse.next([{ ...membership, applId: 200 }]);
    expect(component.submissions[0].applId).toBe(200);
  });

  it('cancels its in-flight request on destruction', () => {
    expect(response.observed).toBeTrue();
    fixture.destroy();
    expect(response.observed).toBeFalse();
  });
});