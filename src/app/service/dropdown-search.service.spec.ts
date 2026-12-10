import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { FsLookupControllerService } from '@cbiit/i2efsws-lib';
import { NGXLogger } from 'ngx-logger';
import { Observable, of, Subject, throwError } from 'rxjs';
import { DropdownSearchService } from './dropdown-search.service';

describe('DropdownSearchService', () => {
  let lookups: jasmine.SpyObj<{
    getFundingRequestApprovers1(term: string): Observable<any[]>;
    getFundingRequestAvailableDesignees(term: string): Observable<any[]>;
    getFundingRequestSkipGrants(term: string): Observable<any[]>;
  }>;
  let logger: jasmine.SpyObj<NGXLogger>;
  let service: DropdownSearchService;

  beforeEach(() => {
    lookups = jasmine.createSpyObj('FsLookupControllerService', [
      'getFundingRequestApprovers1', 'getFundingRequestAvailableDesignees', 'getFundingRequestSkipGrants'
    ]);
    logger = jasmine.createSpyObj('NGXLogger', ['error']);
    TestBed.configureTestingModule({ providers: [
      { provide: FsLookupControllerService, useValue: lookups },
      { provide: NGXLogger, useValue: logger }
    ] });
    service = TestBed.inject(DropdownSearchService);
  });

  it('waits for two characters and debounces the generated approver lookup', fakeAsync(() => {
    lookups.getFundingRequestApprovers1.and.returnValue(of([]));
    const search = service.createSearch('approvers', data => data);
    const subscription = search.items$.subscribe();
    search.terms.next('a');
    tick(500);
    expect(lookups.getFundingRequestApprovers1).not.toHaveBeenCalled();
    search.terms.next('ab');
    tick(200);
    search.terms.next('abc');
    tick(499);
    expect(lookups.getFundingRequestApprovers1).not.toHaveBeenCalled();
    tick(1);
    expect(lookups.getFundingRequestApprovers1).toHaveBeenCalledOnceWith('abc');
    subscription.unsubscribe();
  }));

  it('cancels stale results immediately when the term changes or is cleared', fakeAsync(() => {
    const response = new Subject<any[]>();
    lookups.getFundingRequestAvailableDesignees.and.returnValue(response);
    const search = service.createSearch('designees', data => data);
    const results: any[] = [];
    const subscription = search.items$.subscribe(value => results.push(value));
    search.terms.next('smith');
    tick(500);
    search.terms.next('');
    response.next([{ id: 'old', text: 'Old result' }]);
    expect(results).toEqual([[]]);
    expect(response.observers.length).toBe(0);
    subscription.unsubscribe();
  }));

  it('recovers after a lookup failure and transforms later grant results', fakeAsync(() => {
    lookups.getFundingRequestSkipGrants.and.returnValues(
      throwError(() => new Error('Unavailable')), of([{ skipFullGrantNum: 'R01' }])
    );
    const search = service.createSearch('grants', data => data.map(grant => ({
      id: grant.skipFullGrantNum, text: grant.skipFullGrantNum
    })));
    const results: any[] = [];
    const subscription = search.items$.subscribe(value => results.push(value));
    search.terms.next('R0');
    tick(500);
    search.terms.next('R01');
    tick(500);
    expect(results).toEqual([[], [{ id: 'R01', text: 'R01' }]]);
    expect(logger.error).toHaveBeenCalled();
    subscription.unsubscribe();
  }));
});