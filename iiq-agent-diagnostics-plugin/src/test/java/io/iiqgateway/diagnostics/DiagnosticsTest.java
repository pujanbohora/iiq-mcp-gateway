package io.iiqgateway.diagnostics;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import org.junit.Test;

import sailpoint.api.SailPointContext;
import sailpoint.object.Attributes;
import sailpoint.object.ProvisioningPlan;
import sailpoint.object.ProvisioningResult;
import sailpoint.object.ProvisioningTransaction;
import sailpoint.object.QueryOptions;
import sailpoint.object.TaskResult;
import sailpoint.rest.plugin.RequiredRight;
import sailpoint.tools.Message;

public class DiagnosticsTest {

    private static Message error(String text) {
        return new Message(Message.Type.Error, text);
    }

    private static ProvisioningTransaction transaction(String retryId) {
        ProvisioningPlan.AttributeRequest password = new ProvisioningPlan.AttributeRequest("password", ProvisioningPlan.Operation.Set, "Sup3rS3cret!");
        ProvisioningPlan.AttributeRequest email = new ProvisioningPlan.AttributeRequest("email", ProvisioningPlan.Operation.Set, "private@example.com");
        ProvisioningPlan.AccountRequest request = new ProvisioningPlan.AccountRequest();
        request.add(password);
        request.add(email);
        ProvisioningResult result = new ProvisioningResult();
        result.addError(error("400 : Bad Request for password=Sup3rS3cret!"));
        request.setResult(result);

        Attributes<String, Object> attributes = new Attributes<>();
        attributes.put(ProvisioningTransaction.ATT_REQUEST, request);
        attributes.put(ProvisioningTransaction.ATT_PLAN_RESULT, result);
        if (retryId != null) attributes.put(ProvisioningTransaction.ATT_RETRY_REQUEST_ID, retryId);
        ProvisioningTransaction t = new ProvisioningTransaction();
        t.setStatus(ProvisioningTransaction.Status.Failed);
        t.setApplicationName("SampleApp");
        t.setIdentityName("sample.user");
        t.setAttributes(attributes);
        return t;
    }

    /** Answers only the read calls the diagnostics may use; anything else fails the test. */
    private static SailPointContext context(List<QueryOptions> seen, int count, ProvisioningTransaction... found) {
        return (SailPointContext) Proxy.newProxyInstance(DiagnosticsTest.class.getClassLoader(), new Class<?>[] {SailPointContext.class},
                (proxy, method, args) -> {
                    switch (method.getName()) {
                        case "countObjects": return count;
                        case "getObjects": seen.add((QueryOptions) args[1]); return Arrays.asList(found);
                        case "getObjectById": return null;
                        default: throw new AssertionError("unexpected call: " + method.getName());
                    }
                });
    }

    @Test
    public void attributeValuesNeverAppear() {
        Map<String, Object> out = TransactionDiagnostics.describe(transaction(null));
        String all = out.toString();
        assertFalse(all, all.contains("Sup3rS3cret"));
        assertFalse(all, all.contains("private@example.com"));
        assertEquals(2, ((List<?>) out.get("changes")).size());
        assertTrue(all, all.contains("name=email, op=Set"));
    }

    @Test
    public void nestedErrorsAreFoundOnce() {
        List<?> errors = (List<?>) TransactionDiagnostics.describe(transaction(null)).get("errors");
        assertEquals(1, errors.size());
        assertTrue(errors.get(0).toString().startsWith("400 : Bad Request"));
    }

    @Test
    public void emptyRecordsDoNotCrash() {
        assertEquals(Collections.emptyList(), TransactionDiagnostics.describe(new ProvisioningTransaction()).get("errors"));
        assertEquals(Collections.emptyList(), TaskErrorDiagnostics.describe(new TaskResult()).get("errors"));
    }

    @Test
    public void queryIsLimitedAndNewestFirst() throws Exception {
        List<QueryOptions> seen = new ArrayList<>();
        Map<String, Object> out = new TransactionDiagnostics(context(seen, 7, transaction(null)))
                .find(TransactionQuery.parse("Failed", null, null, null, "1"));
        assertEquals(7, out.get("total"));
        assertEquals(1, seen.get(0).getResultLimit());
        assertEquals("created", seen.get(0).getOrderings().get(0).getColumn());
        assertFalse(seen.get(0).getOrderings().get(0).isAscending());
    }

    @Test
    public void retryKeepsOnlyScheduledRetriesAndSaysWhenIncomplete() throws Exception {
        Map<String, Object> out = new TransactionDiagnostics(context(new ArrayList<>(), 500, transaction(null), transaction("r1"), transaction("r2")))
                .find(TransactionQuery.parse("retry", null, null, null, "1"));
        assertEquals(2, out.get("total"));
        assertEquals(1, out.get("returned"));
        assertEquals(true, out.get("incomplete"));
    }

    @Test
    public void statusWordsMapToIiqStatuses() {
        assertEquals(ProvisioningTransaction.Status.Success, TransactionQuery.parse("Committed", null, null, null, null).status);
        assertEquals(ProvisioningTransaction.Status.Pending, TransactionQuery.parse("Retry", null, null, null, null).status);
        assertNull(TransactionQuery.parse(" ", null, null, null, null).status);
        assertEquals(TransactionQuery.DEFAULT_LIMIT, TransactionQuery.parse(null, null, null, null, null).limit);
    }

    @Test
    public void badInputIsRejected() {
        String[][] bad = {{"Broken", null, null}, {null, "yesterday", null}, {null, null, "51"}, {null, null, "0"}, {null, null, "x"}};
        for (String[] b : bad) {
            try {
                TransactionQuery.parse(b[0], null, null, b[1], b[2]);
                fail("accepted " + Arrays.toString(b));
            } catch (IllegalArgumentException expected) {
                // good
            }
        }
    }

    @Test
    public void credentialsInTextAreMasked() {
        String[] texts = {"password=hunter2x", "\"client_secret\": \"hunter2x yz\"", "jdbc:mysql://root:hunter2x@db/x",
                "Authorization: Bearer hunter2xhunter2x", "accessToken: hunter2x", "user_pwd='hunter2x'"};
        for (String text : texts) assertFalse(SafeText.clean(text), SafeText.clean(text).contains("hunter2x"));
        String normal = "Exception for url: http://127.0.0.1:8099/v1/users : 400 : Bad Request";
        assertEquals(normal, SafeText.clean(normal));
    }

    @Test
    public void taskShowsErrorsWarningsAndStack() {
        TaskResult task = new TaskResult();
        task.addMessage(error("it broke"));
        task.addMessage(new Message(Message.Type.Warn, "careful"));
        task.setStack("java.lang.NullPointerException\n at X");
        Map<String, Object> out = TaskErrorDiagnostics.describe(task);
        assertEquals(Collections.singletonList("it broke"), out.get("errors"));
        assertEquals(Collections.singletonList("careful"), out.get("warnings"));
        assertTrue(out.get("stackTrace").toString().contains("NullPointerException"));
    }

    @Test
    public void unknownTaskGivesNull() throws Exception {
        assertNull(new TaskErrorDiagnostics(context(new ArrayList<>(), 0)).describe("nope"));
    }

    @Test
    public void everyEndpointRequiresTheRight() {
        int endpoints = 0;
        for (Method m : AgentDiagnosticsResource.class.getDeclaredMethods()) {
            if (m.getAnnotation(javax.ws.rs.Path.class) == null) continue;
            endpoints++;
            assertEquals("AgentDiagnosticsRead", m.getAnnotation(RequiredRight.class).value());
        }
        assertEquals(2, endpoints);
    }
}
