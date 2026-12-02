using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>For tests that change the whole process, such as its environment, so they run apart from parallel tests.</summary>
[CollectionDefinition(nameof(ProcessEnvironmentCollection), DisableParallelization = true)]
public sealed class ProcessEnvironmentCollection;
