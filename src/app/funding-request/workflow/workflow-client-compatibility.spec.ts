import { of } from 'rxjs';
import { WorkflowComponent } from './workflow.component';
import { WorkflowModel } from './workflow.model';

describe('Funding request workflow client compatibility', () => {
  const record = { approverLdap: 'approver', delegateTo: 'delegate', fprId: 42 };
  const cases = [
    { name: 'array', response: [record, record], expected: [record, record] },
    { name: 'single object', response: record, expected: [record] },
    { name: 'empty array', response: [], expected: [] },
    { name: 'null', response: null, expected: [] },
    { name: 'undefined', response: undefined, expected: [] }
  ];

  for (const testCase of cases) {
    it(`initializes approvers from a ${testCase.name} response`, () => {
      const context = {
        workflowControllerService: {
          getRequestApprovers: jasmine.createSpy().and.returnValue(of(testCase.response))
        },
        requestModel: { requestDto: { frqId: 123 } },
        processApproversResult: jasmine.createSpy(),
        requestIntegrationService: { approverInitializationEmitter: { next: jasmine.createSpy() } }
      };

      WorkflowModel.prototype.initialize.call(context);

      expect(context.workflowControllerService.getRequestApprovers).toHaveBeenCalledWith(123);
      expect(context.processApproversResult).toHaveBeenCalledWith(testCase.expected);
      expect(context.requestIntegrationService.approverInitializationEmitter.next).toHaveBeenCalled();
    });

    it(`retrieves designees from a ${testCase.name} response`, () => {
      const context = {
        workflowControllerService: {
          getApproverDesignees: jasmine.createSpy().and.returnValue(of(testCase.response))
        },
        logger: { debug: jasmine.createSpy() }
      };
      const approver = { approverLdap: 'approver', designees: [] };

      WorkflowModel.prototype.retrieveDesignees.call(context, approver);

      expect(context.workflowControllerService.getApproverDesignees).toHaveBeenCalledWith('approver');
      expect(approver.designees).toEqual(testCase.expected);
    });

    it(`retrieves completed plans from a ${testCase.name} response`, () => {
      const context = {
        workflowService: { getCompletedPlan: jasmine.createSpy().and.returnValue(of(testCase.response)) },
        requestModel: { requestDto: { frqId: 123 } },
        workflowModel: { isUserNextInChain: true, lastInChain: true },
        completedPfrs: []
      };

      WorkflowComponent.prototype.fetchCompletedPfr.call(context);

      expect(context.workflowService.getCompletedPlan).toHaveBeenCalledWith(123);
      expect(context.completedPfrs).toEqual(testCase.expected);
    });
  }
});