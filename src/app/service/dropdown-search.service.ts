import { Injectable } from '@angular/core';
import { FsLookupControllerService } from '@cbiit/i2efsws-lib';
import { NGXLogger } from 'ngx-logger';
import { Observable, Subject, of, timer } from 'rxjs';
import { catchError, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import { DropdownOption } from '../shared/dropdown-option';

@Injectable({ providedIn: 'root' })
export class DropdownSearchService {
  constructor(private lookups: FsLookupControllerService, private logger: NGXLogger) {}

  createSearch(kind: 'approvers' | 'designees' | 'grants', transform: (data: any[]) => DropdownOption[]): {
    terms: Subject<string>;
    items$: Observable<DropdownOption[]>;
  } {
    const terms = new Subject<string>();
    const items$ = terms.pipe(
      distinctUntilChanged(),
      switchMap(term => !term || term.length < 2 ? of([]) : timer(500).pipe(
        switchMap(() => this.lookup(kind, term)),
        map(transform),
        catchError(error => {
          this.logger.error('Dropdown search failed', error, { kind });
          return of([]);
        })
      ))
    );
    return { terms, items$ };
  }

  private lookup(kind: 'approvers' | 'designees' | 'grants', term: string): Observable<any[]> {
    switch (kind) {
      case 'approvers': return this.lookups.getFundingRequestApprovers1(term);
      case 'designees': return this.lookups.getFundingRequestAvailableDesignees(term);
      case 'grants': return this.lookups.getFundingRequestSkipGrants(term);
    }
  }
}