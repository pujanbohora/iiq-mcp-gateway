package io.iiqgateway.diagnostics;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import sailpoint.api.SailPointContext;
import sailpoint.object.Attributes;
import sailpoint.object.Filter;
import sailpoint.object.ProvisioningPlan;
import sailpoint.object.ProvisioningResult;
import sailpoint.object.ProvisioningTransaction;
import sailpoint.object.QueryOptions;
import sailpoint.tools.GeneralException;

/**
 * Reads ProvisioningTransaction records.
 * The stored request can hold passwords, so only named fields are copied out: attribute names, never their values.
 */
final class TransactionDiagnostics {

    /** Retry is kept in a serialized attribute that cannot be queried, so this many Pending records are checked. */
    static final int RETRY_WINDOW = 200;

    private final SailPointContext context;

    TransactionDiagnostics(SailPointContext context) {
        this.context = context;
    }

    /**
     * Runs the search with a result limit.
     *
     * @return total, returned, incomplete (true when older Pending records were not checked for a retry) and items
     */
    Map<String, Object> find(TransactionQuery query) throws GeneralException {
        QueryOptions options = new QueryOptions();
        if (query.status != null) options.addFilter(Filter.eq("status", query.status));
        if (query.identityName != null) options.addFilter(Filter.eq("identityName", query.identityName));
        if (query.application != null) options.addFilter(Filter.eq("applicationName", query.application));
        if (query.since != null) options.addFilter(Filter.gt("created", query.since));
        int matching = context.countObjects(ProvisioningTransaction.class, options);

        options.addOrdering("created", false);
        options.addOrdering("id", false);
        options.setResultLimit(query.retryOnly ? RETRY_WINDOW : query.limit);

        List<Map<String, Object>> items = new ArrayList<>();
        int retries = 0;
        for (ProvisioningTransaction transaction : context.getObjects(ProvisioningTransaction.class, options)) {
            if (query.retryOnly && !hasRetry(transaction)) continue;
            retries++;
            if (items.size() < query.limit) items.add(describe(transaction));
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("total", query.retryOnly ? retries : matching);
        out.put("returned", items.size());
        out.put("incomplete", query.retryOnly && matching > RETRY_WINDOW);
        out.put("items", items);
        return out;
    }

    /** Copies the safe fields of one transaction, with errors collected from the plan, the request and each attribute. */
    static Map<String, Object> describe(ProvisioningTransaction t) {
        Attributes<String, Object> attributes = t.getAttributes();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", t.getId());
        out.put("created", SafeText.time(t.getCreated()));
        out.put("status", t.getStatus() == null ? null : t.getStatus().name());
        out.put("type", t.getType() == null ? null : t.getType().name());
        out.put("operation", SafeText.clean(t.getOperation()));
        out.put("source", SafeText.clean(t.getSource()));
        out.put("application", SafeText.clean(t.getApplicationName()));
        out.put("integration", SafeText.clean(t.getIntegration()));
        out.put("identityName", SafeText.clean(t.getIdentityName()));
        out.put("account", SafeText.clean(t.getNativeIdentity()));

        Map<String, Object> retry = new LinkedHashMap<>();
        retry.put("scheduled", hasRetry(t));
        retry.put("count", attributes == null ? 0 : attributes.getInt(ProvisioningTransaction.ATT_RETRY_COUNT));
        retry.put("timedOut", attributes != null && attributes.getBoolean(ProvisioningTransaction.ATT_TIMED_OUT));
        out.put("retry", retry);

        Set<String> errors = new LinkedHashSet<>();
        List<Map<String, Object>> changes = new ArrayList<>();
        if (attributes != null) {
            addErrors(errors, attributes.get(ProvisioningTransaction.ATT_PLAN_RESULT));
            Object request = attributes.get(ProvisioningTransaction.ATT_REQUEST);
            if (request instanceof ProvisioningPlan.AbstractRequest) {
                ProvisioningPlan.AbstractRequest r = (ProvisioningPlan.AbstractRequest) request;
                addErrors(errors, r.getResult());
                addChanges(changes, errors, r.getAttributeRequests());
                addChanges(changes, errors, r.getPermissionRequests());
            }
        }
        out.put("changes", changes);
        out.put("errors", new ArrayList<>(errors));
        return out;
    }

    private static boolean hasRetry(ProvisioningTransaction t) {
        return t.getAttributes() != null
                && t.getAttributes().getString(ProvisioningTransaction.ATT_RETRY_REQUEST_ID) != null;
    }

    private static void addChanges(List<Map<String, Object>> changes, Set<String> errors,
                                   List<? extends ProvisioningPlan.GenericRequest> requests) {
        if (requests == null) return;
        for (ProvisioningPlan.GenericRequest request : requests) {
            Map<String, Object> change = new LinkedHashMap<>();
            change.put("name", SafeText.clean(request.getName()));
            change.put("op", request.getOp() == null ? null : request.getOp().name());
            changes.add(change);
            addErrors(errors, request.getResult());
        }
    }

    private static void addErrors(Set<String> errors, Object result) {
        if (result instanceof ProvisioningResult) errors.addAll(SafeText.messages(((ProvisioningResult) result).getErrors()));
    }
}
