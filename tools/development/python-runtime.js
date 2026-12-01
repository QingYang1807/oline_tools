const indexURL = 'https://cdn.jsdelivr.net/pyodide/v0.24.1/full/';

const runtime = (async () => {
    importScripts(indexURL + 'pyodide.js');
    const pyodide = await loadPyodide({
        indexURL,
        env: { MPLBACKEND: 'Agg' },
        stdout: text => postMessage({ type: 'stdout', text }),
        stderr: text => postMessage({ type: 'stderr', text })
    });
    const plotNamespace = pyodide.runPython('dict()');
    const renderPlots = pyodide.runPython(`
def render_plots():
    import sys
    plt = sys.modules.get('matplotlib.pyplot')
    if plt is None:
        return []

    import base64
    import io
    images = []
    for number in plt.get_fignums():
        figure = plt.figure(number)
        with io.BytesIO() as buffer:
            figure.savefig(buffer, format='png', dpi=100, bbox_inches='tight')
            images.append(base64.b64encode(buffer.getvalue()).decode('ascii'))
        plt.close(figure)
    return images

render_plots
    `, { globals: plotNamespace });
    plotNamespace.destroy();
    return { pyodide, renderPlots };
})();

runtime.then(
    () => postMessage({ type: 'ready' }),
    error => postMessage({ type: 'init-error', text: error.message })
);

self.onmessage = async ({ data: code }) => {
    try {
        const { pyodide, renderPlots } = await runtime;
        await pyodide.loadPackagesFromImports(code);
        const result = await pyodide.runPythonAsync(code);
        try {
            if (result !== undefined) postMessage({ type: 'result', text: String(result) });
        } finally {
            if (result instanceof pyodide.ffi.PyProxy) result.destroy();
        }

        const images = renderPlots();
        try {
            for (const payload of images.toJs()) postMessage({ type: 'plot', payload });
        } finally {
            images.destroy();
        }
        postMessage({ type: 'complete' });
    } catch (error) {
        postMessage({ type: 'execution-error', text: error.message });
    }
};
