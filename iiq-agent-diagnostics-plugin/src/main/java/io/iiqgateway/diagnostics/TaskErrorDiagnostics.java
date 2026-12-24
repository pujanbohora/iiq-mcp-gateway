package io.iiqgateway.diagnostics;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import sailpoint.api.SailPointContext;
import sailpoint.object.TaskResult;
import sailpoint.tools.GeneralException;

/** Explains why a task failed: its messages, its stored stack trace if IIQ kept one, and errors from its partitions. */
final class TaskErrorDiagnostics {

    private static final int MAX_PARTITIONS = 20;

    private final SailPointContext context;

    TaskErrorDiagnostics(SailPointContext context) {
        this.context = context;
    }

    /** Returns null when there is no such task result. */
    Map<String, Object> describe(String id) throws GeneralException {
        TaskResult task = context.getObjectById(TaskResult.class, id);
        return task == null ? null : describe(task);
    }

    /** Copies the safe fields of one task result. Only partitions with errors or warnings are listed. */
    static Map<String, Object> describe(TaskResult task) {
        Map<String, Object> out = summary(task);
        out.put("id", task.getId());
        out.put("definition", task.getDefinition() == null ? null : SafeText.clean(task.getDefinition().getName()));
        out.put("launched", SafeText.time(task.getLaunched()));
        out.put("completed", SafeText.time(task.getCompleted()));
        out.put("launcher", SafeText.clean(task.getLauncher()));
        out.put("host", SafeText.clean(task.getHost()));
        out.put("stackTrace", SafeText.stack(task.getStack()));

        List<Map<String, Object>> partitions = new ArrayList<>();
        if (task.getPartitionResults() != null) {
            for (TaskResult partition : task.getPartitionResults()) {
                Map<String, Object> part = summary(partition);
                boolean hasProblem = !((List<?>) part.get("errors")).isEmpty() || !((List<?>) part.get("warnings")).isEmpty();
                if (hasProblem && partitions.size() < MAX_PARTITIONS) partitions.add(part);
            }
        }
        out.put("partitionProblems", partitions);
        return out;
    }

    private static Map<String, Object> summary(TaskResult task) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("name", SafeText.clean(task.getName()));
        out.put("status", task.getCompletionStatus() == null ? null : task.getCompletionStatus().name());
        out.put("errors", SafeText.messages(task.getErrors()));
        out.put("warnings", SafeText.messages(task.getWarnings()));
        return out;
    }
}
